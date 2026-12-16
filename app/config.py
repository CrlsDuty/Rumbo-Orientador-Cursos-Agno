"""Configuración leída solo de variables de entorno. Nunca imprime claves."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE = Path(__file__).resolve().parent.parent
load_dotenv(BASE / ".env")

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")
GEMINI_EMBEDDING_MODEL = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
EMBEDDING_DIM = int(os.getenv("EMBEDDING_DIM", "768"))
COLECCION = os.getenv("VECTOR_COLLECTION", "rumbo_guias")

DATABASE_URL = os.getenv("DATABASE_URL", "")
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "")

# Límites de uso por usuario (protegen costos y cuota del modelo).
MAX_MENSAJE = 2000
MENSAJES_POR_VENTANA = int(os.getenv("RATE_LIMIT_MESSAGES", "20"))
VENTANA_SEGUNDOS = int(os.getenv("RATE_LIMIT_WINDOW", "600"))

REQUERIDAS = ("GOOGLE_API_KEY", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_ANON_KEY")


def faltantes() -> list[str]:
    return [v for v in REQUERIDAS if not os.getenv(v, "").strip()]


def comprobar():
    if faltan := faltantes():
        raise SystemExit("Faltan variables de entorno: " + ", ".join(faltan)
                         + ". Revisa .env (local) o el panel de Render (producción).")


def url_sqlalchemy() -> str:
    """PGVector usa SQLAlchemy con el driver psycopg 3."""
    url = DATABASE_URL
    for prefijo in ("postgresql://", "postgres://"):
        if url.startswith(prefijo):
            return "postgresql+psycopg://" + url[len(prefijo):]
    return url
