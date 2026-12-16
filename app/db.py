"""Postgres (Supabase): checkpointer de LangGraph y tabla de conversaciones por usuario.

Seguridad: Supabase publica el esquema `public` por su API REST con la clave anónima,
que el navegador conoce. Por eso, a todas las tablas del agente se les activa RLS sin
políticas y se revocan los permisos de `anon` y `authenticated`: solo el backend, que se
conecta como dueño de las tablas, puede leerlas.
"""
from datetime import datetime, timezone
from uuid import uuid4

from langgraph.checkpoint.postgres import PostgresSaver
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app import config

TABLAS_PRIVADAS = ["conversaciones", "checkpoints", "checkpoint_blobs", "checkpoint_writes",
                   "checkpoint_migrations", "langchain_pg_collection", "langchain_pg_embedding"]

ESQUEMA = """
CREATE TABLE IF NOT EXISTS conversaciones (
    thread_id  TEXT PRIMARY KEY,
    user_id    UUID NOT NULL,
    titulo     TEXT NOT NULL DEFAULT 'Nueva conversación',
    creada     TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizada TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversaciones_usuario ON conversaciones (user_id, actualizada DESC);
"""

BLINDAJE = """
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY %s LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%%I ENABLE ROW LEVEL SECURITY', t);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE format('REVOKE ALL ON public.%%I FROM anon, authenticated', t);
      END IF;
    END IF;
  END LOOP;
END $$;
"""

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            config.DATABASE_URL, min_size=1, max_size=5, open=True,
            kwargs={"autocommit": True, "prepare_threshold": None, "row_factory": dict_row},
            check=ConnectionPool.check_connection)
    return _pool


def checkpointer() -> PostgresSaver:
    return PostgresSaver(pool())


def preparar():
    """Crea tablas (idempotente) y les quita el acceso público. Se llama al iniciar."""
    checkpointer().setup()
    with pool().connection() as con:
        con.execute(ESQUEMA)
        blindar(con)


def blindar(con):
    arreglo = "ARRAY[" + ",".join(f"'{t}'" for t in TABLAS_PRIVADAS) + "]"
    con.execute(BLINDAJE % arreglo)


# ------------------------------------------------------------ conversaciones
def listar(user_id: str) -> list[dict]:
    with pool().connection() as con:
        return con.execute(
            "SELECT thread_id, titulo, creada, actualizada FROM conversaciones "
            "WHERE user_id = %s ORDER BY actualizada DESC LIMIT 100", (user_id,)).fetchall()


def crear(user_id: str, titulo: str = "Nueva conversación") -> dict:
    with pool().connection() as con:
        return con.execute(
            "INSERT INTO conversaciones (thread_id, user_id, titulo) VALUES (%s, %s, %s) "
            "RETURNING thread_id, titulo, creada, actualizada",
            (str(uuid4()), user_id, titulo[:80])).fetchone()


def obtener(user_id: str, thread_id: str) -> dict | None:
    """Solo devuelve la conversación si pertenece al usuario: base del aislamiento."""
    with pool().connection() as con:
        return con.execute(
            "SELECT thread_id, titulo, creada, actualizada FROM conversaciones "
            "WHERE thread_id = %s AND user_id = %s", (thread_id, user_id)).fetchone()


def tocar(user_id: str, thread_id: str, titulo: str | None = None):
    with pool().connection() as con:
        con.execute(
            "UPDATE conversaciones SET actualizada = %s, titulo = COALESCE(%s, titulo) "
            "WHERE thread_id = %s AND user_id = %s",
            (datetime.now(timezone.utc), titulo[:80] if titulo else None, thread_id, user_id))


def eliminar(user_id: str, thread_id: str) -> bool:
    with pool().connection() as con:
        fila = con.execute("DELETE FROM conversaciones WHERE thread_id = %s AND user_id = %s "
                           "RETURNING thread_id", (thread_id, user_id)).fetchone()
    if fila:
        checkpointer().delete_thread(thread_id)
    return fila is not None
