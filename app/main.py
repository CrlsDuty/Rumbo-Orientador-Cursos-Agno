"""API FastAPI + interfaz web estática de Rumbo."""
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app import agente, config, db, rag
from app.auth import Usuario, limitar, usuario_actual

log = logging.getLogger("rumbo")
STATIC = Path(__file__).with_name("static")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    config.comprobar()
    rag.vectorstore()      # crea la extensión vector y las tablas de PGVector si faltan
    db.preparar()          # checkpointer + conversaciones + RLS/revocaciones
    agente.agente()
    yield
    db.pool().close()


app = FastAPI(title="Rumbo · Orientador de cursos", lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def cabeceras_seguridad(request: Request, call_next):
    resp = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-cache"   # revalida con ETag: siempre la última versión
    elif request.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"   # datos privados del usuario
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; "
        "style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; "
        f"connect-src 'self' {config.SUPABASE_URL} https://cdn.jsdelivr.net; "
        "img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
    return resp


class Mensaje(BaseModel):
    texto: str = Field(min_length=1, max_length=config.MAX_MENSAJE)


class Titulo(BaseModel):
    titulo: str = Field(min_length=1, max_length=80)


def propia(usuario: Usuario, thread_id: str) -> dict:
    conv = db.obtener(usuario.id, thread_id)
    if conv is None:  # 404 también si existe pero es de otro usuario: no se revela
        raise HTTPException(404, "Conversación no encontrada.")
    return conv


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/api/config")
def config_publica():
    """Solo datos públicos por diseño (URL y clave anónima de Supabase)."""
    return {"supabaseUrl": config.SUPABASE_URL, "supabaseAnonKey": config.SUPABASE_ANON_KEY}


@app.get("/api/yo")
async def yo(usuario: Usuario = Depends(usuario_actual)):
    return {"id": usuario.id, "email": usuario.email}


@app.get("/api/conversaciones")
def listar(usuario: Usuario = Depends(usuario_actual)):
    return db.listar(usuario.id)


@app.post("/api/conversaciones", status_code=201)
def crear(usuario: Usuario = Depends(usuario_actual)):
    return db.crear(usuario.id)


@app.get("/api/conversaciones/{thread_id}")
def abrir(thread_id: str, usuario: Usuario = Depends(usuario_actual)):
    conv = propia(usuario, thread_id)
    return {**conv, "mensajes": agente.historial(thread_id, usuario.id)}


@app.patch("/api/conversaciones/{thread_id}")
def renombrar(thread_id: str, datos: Titulo, usuario: Usuario = Depends(usuario_actual)):
    propia(usuario, thread_id)
    db.tocar(usuario.id, thread_id, datos.titulo.strip())
    return db.obtener(usuario.id, thread_id)


@app.delete("/api/conversaciones/{thread_id}", status_code=204)
def eliminar(thread_id: str, usuario: Usuario = Depends(usuario_actual)):
    if not db.eliminar(usuario.id, thread_id):
        raise HTTPException(404, "Conversación no encontrada.")


@app.post("/api/conversaciones/{thread_id}/mensajes")
def enviar(thread_id: str, datos: Mensaje, usuario: Usuario = Depends(usuario_actual)):
    conv = propia(usuario, thread_id)
    limitar(usuario)
    texto = datos.texto.strip()
    try:
        respuesta = agente.responder(thread_id, usuario.id, texto)
    except Exception:
        log.exception("Fallo del agente en %s", thread_id)
        raise HTTPException(502, "El modelo no respondió. Intenta de nuevo en unos segundos.")
    nuevo_titulo = texto[:60] if conv["titulo"] == "Nueva conversación" else None
    db.tocar(usuario.id, thread_id, nuevo_titulo)
    return {**respuesta, "titulo": nuevo_titulo or conv["titulo"]}


app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def inicio():
    return FileResponse(STATIC / "index.html")
