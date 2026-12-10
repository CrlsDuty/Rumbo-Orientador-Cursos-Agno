"""Configuración compartida. Nunca imprime la clave API."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE = Path(__file__).resolve().parent
load_dotenv(BASE / ".env")
os.environ.setdefault("AGNO_TELEMETRY", "false")
os.environ.setdefault("ANONYMIZED_TELEMETRY", "false")
DATOS = BASE / "data"
DATOS.mkdir(exist_ok=True)
MODELO = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")
EMBEDDING = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")


def comprobar_clave():
    if not os.getenv("GOOGLE_API_KEY", "").strip():
        raise SystemExit(
            "Falta GOOGLE_API_KEY. Abre .env y guarda allí tu clave de Gemini. "
            "No la compartas en el chat."
        )
