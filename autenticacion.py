"""Cuentas locales y cookies HttpOnly; Agno verifica el JWT y aísla las sesiones."""
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import jwt
from agno.os.middleware.jwt import JWTMiddleware, TokenSource
from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, Field
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

COOKIE = "orientador_acceso"
ISSUER = "orientador-cursos"
PUBLICAS = ["/auth/register", "/auth/login", "/health", "/docs", "/openapi.json", "/docs/oauth2-redirect"]
SCOPES = ["agents:read", "agents:orientador-cursos:run", "sessions:read", "sessions:write", "sessions:delete",
          "knowledge:read", "knowledge:write", "knowledge:delete"]
# Agno guarda cada documento con el user_id del JWT: un usuario solo ve y borra los suyos.
MAX_SUBIDA = 10 * 1024 * 1024 + 64 * 1024  # 10 MB de archivo + campos del formulario
BLOQUEADAS = {("POST", "/knowledge/remote-content")}


class Credenciales(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=10, max_length=128)


class Registro(Credenciales):
    name: str = Field(min_length=2, max_length=80)


class Cuentas:
    def __init__(self, carpeta: Path):
        carpeta.mkdir(parents=True, exist_ok=True)
        self.archivo = carpeta / "usuarios.db"
        clave = carpeta / ".auth-secret"
        try:
            with clave.open("x", encoding="utf-8") as archivo:
                archivo.write(secrets.token_urlsafe(48))
        except FileExistsError:
            pass
        self.secret = clave.read_text(encoding="utf-8").strip()
        self.duracion = 8 * 60 * 60
        self.segura = os.getenv("AUTH_COOKIE_SECURE", "false").lower() == "true"
        self.origenes = {"http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:7777", "http://127.0.0.1:7777"}
        self.origenes.update(filter(None, os.getenv("AUTH_ALLOWED_ORIGINS", "").split(",")))
        with self.conectar() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS usuarios (
                    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL,
                    nombre TEXT NOT NULL, password_hash TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS accesos (
                    id TEXT PRIMARY KEY, usuario TEXT NOT NULL, expira INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS intentos (
                    clave TEXT NOT NULL, fecha INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS intentos_clave ON intentos(clave, fecha);
            """)
        self.hash_ficticio = self.hash_password(secrets.token_urlsafe(24))

    @contextmanager
    def conectar(self):
        conexion = sqlite3.connect(self.archivo, timeout=10)
        conexion.row_factory = sqlite3.Row
        try:
            with conexion:
                yield conexion
        finally:
            conexion.close()

    @staticmethod
    def hash_password(password: str, sal: str | None = None):
        sal = sal or secrets.token_hex(16)
        valor = hashlib.scrypt(password.encode(), salt=bytes.fromhex(sal), n=16384, r=8, p=1).hex()
        return f"{sal}:{valor}"

    @staticmethod
    def email(valor: str):
        valor = valor.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", valor):
            raise HTTPException(422, "Escribe un correo válido.")
        return valor

    def limitar(self, request: Request, email: str):
        ip = request.client.host if request.client else "local"
        claves = [hashlib.sha256(f"{ip}:{email}".encode()).hexdigest(), f"ip:{ip}"]
        ahora = int(time.time())
        with self.conectar() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM intentos WHERE fecha < ?", (ahora - 900,))
            for clave, limite in zip(claves, [8, 50]):
                cuenta = db.execute("SELECT COUNT(*) FROM intentos WHERE clave = ?", (clave,)).fetchone()[0]
                if cuenta >= limite:
                    raise HTTPException(429, "Demasiados intentos. Espera 15 minutos.")
            db.executemany("INSERT INTO intentos VALUES (?, ?)", [(c, ahora) for c in claves])

    def emitir(self, usuario, response: Response):
        ahora = int(time.time())
        identificador = secrets.token_urlsafe(32)
        with self.conectar() as db:
            db.execute("DELETE FROM accesos WHERE expira < ?", (ahora,))
            db.execute("INSERT INTO accesos VALUES (?, ?, ?)", (identificador, usuario["id"], ahora + self.duracion))
        token = jwt.encode({"sub": usuario["id"], "jti": identificador, "iat": ahora,
                            "exp": ahora + self.duracion, "iss": ISSUER, "scopes": SCOPES},
                           self.secret, algorithm="HS256")
        response.set_cookie(COOKIE, token, httponly=True, secure=self.segura,
                            samesite="strict", max_age=self.duracion, path="/")
        response.headers["Cache-Control"] = "no-store"
        return self.publico(usuario)

    @staticmethod
    def publico(usuario):
        return {"id": usuario["id"], "name": usuario["nombre"], "email": usuario["email"]}

    def verificar(self, token):
        try:
            payload = jwt.decode(token or "", self.secret, algorithms=["HS256"], issuer=ISSUER,
                                 options={"require": ["exp", "sub", "jti"]})
        except jwt.InvalidTokenError:
            return None
        with self.conectar() as db:
            usuario = db.execute("""SELECT u.* FROM usuarios u JOIN accesos a ON a.usuario=u.id
                                    WHERE a.id=? AND a.usuario=? AND a.expira>?""",
                                 (payload["jti"], payload["sub"], int(time.time()))).fetchone()
        return (usuario, payload) if usuario else None


class GuardiaAcceso(BaseHTTPMiddleware):
    """Revoca cookies al salir y rechaza escrituras de otros orígenes."""
    def __init__(self, app, cuentas: Cuentas):
        super().__init__(app)
        self.cuentas = cuentas

    async def dispatch(self, request, call_next):
        ruta = request.url.path.rstrip("/") or "/"
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origen = request.headers.get("origin")
            if (origen and origen not in self.cuentas.origenes) or request.headers.get("sec-fetch-site") == "cross-site":
                return JSONResponse({"detail": "Origen no permitido."}, status_code=403)
        if (request.method, ruta) in BLOQUEADAS:
            return JSONResponse({"detail": "Operación no disponible."}, status_code=403)
        if request.method == "POST" and ruta == "/knowledge/content":
            try:
                largo = int(request.headers.get("content-length", "0"))
            except ValueError:
                largo = 0
            if largo > MAX_SUBIDA:
                return JSONResponse({"detail": "El archivo supera 10 MB."}, status_code=413)
        if ruta not in PUBLICAS and request.method != "OPTIONS":
            if not self.cuentas.verificar(request.cookies.get(COOKIE)):
                return JSONResponse({"detail": "Inicia sesión para continuar."}, status_code=401)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response


def crear_autenticacion(carpeta: Path):
    cuentas = Cuentas(carpeta)
    app = FastAPI()

    @app.post("/auth/register", tags=["Autenticación"], status_code=201)
    def registrar(datos: Registro, request: Request, response: Response):
        email = cuentas.email(datos.email)
        cuentas.limitar(request, email)
        nombre = datos.name.strip()
        if len(nombre) < 2 or not datos.password.strip():
            raise HTTPException(422, "Revisa el nombre y la contraseña.")
        usuario = {"id": str(uuid4()), "email": email, "nombre": nombre}
        try:
            with cuentas.conectar() as db:
                db.execute("INSERT INTO usuarios VALUES (?, ?, ?, ?)",
                           (usuario["id"], email, nombre, cuentas.hash_password(datos.password)))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "No se pudo registrar ese correo. Prueba iniciar sesión.")
        return cuentas.emitir(usuario, response)

    @app.post("/auth/login", tags=["Autenticación"])
    def ingresar(datos: Credenciales, request: Request, response: Response):
        email = cuentas.email(datos.email)
        cuentas.limitar(request, email)
        with cuentas.conectar() as db:
            usuario = db.execute("SELECT * FROM usuarios WHERE email=?", (email,)).fetchone()
        guardado = usuario["password_hash"] if usuario else cuentas.hash_ficticio
        valido = hmac.compare_digest(cuentas.hash_password(datos.password, guardado.split(":")[0]), guardado)
        if not usuario or not valido:
            raise HTTPException(401, "Correo o contraseña incorrectos.")
        return cuentas.emitir(usuario, response)

    @app.get("/auth/me", tags=["Autenticación"])
    def actual(request: Request):
        acceso = cuentas.verificar(request.cookies.get(COOKIE))
        if not acceso:
            raise HTTPException(401, "Inicia sesión para continuar.")
        return cuentas.publico(acceso[0])

    @app.post("/auth/logout", tags=["Autenticación"], status_code=204)
    def salir(request: Request):
        acceso = cuentas.verificar(request.cookies.get(COOKIE))
        if acceso:
            with cuentas.conectar() as db:
                db.execute("DELETE FROM accesos WHERE id=?", (acceso[1]["jti"],))
        response = Response(status_code=204)
        response.delete_cookie(COOKIE, path="/", httponly=True, samesite="strict", secure=cuentas.segura)
        return response

    return app, cuentas


def proteger(app: FastAPI, cuentas: Cuentas):
    # El middleware oficial verifica firma, permisos y fija user_id desde sub.
    app.add_middleware(JWTMiddleware, verification_keys=[cuentas.secret], algorithm="HS256",
                       issuer=ISSUER, token_source=TokenSource.COOKIE, cookie_name=COOKIE,
                       authorization=True, user_isolation=True, excluded_route_paths=PUBLICAS)
    app.add_middleware(GuardiaAcceso, cuentas=cuentas)
