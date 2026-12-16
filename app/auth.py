"""Supabase Auth: el navegador inicia sesión con supabase-js y envía el access token;
el backend lo valida contra Supabase (GET /auth/v1/user) y obtiene el user_id real.
El user_id nunca se acepta desde el cliente."""
import hashlib
import time
from collections import deque
from dataclasses import dataclass

import httpx
from fastapi import Header, HTTPException

from app import config

_cache: dict[str, tuple[float, "Usuario"]] = {}
_uso: dict[str, deque] = {}
CACHE_SEG = 60


@dataclass(frozen=True)
class Usuario:
    id: str
    email: str


async def usuario_actual(authorization: str = Header(default="")) -> Usuario:
    if not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Inicia sesión para continuar.")
    token = authorization[7:].strip()
    clave = hashlib.sha256(token.encode()).hexdigest()
    ahora = time.monotonic()
    if (hit := _cache.get(clave)) and hit[0] > ahora:
        return hit[1]
    try:
        async with httpx.AsyncClient(timeout=10) as cliente:
            r = await cliente.get(f"{config.SUPABASE_URL}/auth/v1/user",
                                  headers={"apikey": config.SUPABASE_ANON_KEY,
                                           "Authorization": f"Bearer {token}"})
    except httpx.HTTPError:
        raise HTTPException(503, "No se pudo verificar la sesión. Intenta de nuevo.")
    if r.status_code != 200:
        raise HTTPException(401, "Sesión inválida o vencida. Vuelve a iniciar sesión.")
    datos = r.json()
    usuario = Usuario(id=datos["id"], email=datos.get("email", ""))
    if len(_cache) > 1000:
        _cache.clear()
    _cache[clave] = (ahora + CACHE_SEG, usuario)
    return usuario


def limitar(usuario: Usuario):
    """Ventana deslizante en memoria: N mensajes por usuario cada X segundos."""
    ahora = time.monotonic()
    marcas = _uso.setdefault(usuario.id, deque())
    while marcas and marcas[0] < ahora - config.VENTANA_SEGUNDOS:
        marcas.popleft()
    if len(marcas) >= config.MENSAJES_POR_VENTANA:
        raise HTTPException(429, "Has enviado muchos mensajes seguidos. Espera unos minutos.")
    marcas.append(ahora)
