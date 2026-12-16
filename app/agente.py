"""Agente LangChain (create_agent) con RAG, herramientas externas y checkpointer Postgres."""
import re
from functools import lru_cache
from pathlib import Path

from langchain.agents import create_agent
from langchain.agents.middleware import ModelCallLimitMiddleware, ToolCallLimitMiddleware
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from app import config, db
from app.herramientas import buscar_web, leer_pagina_curso
from app.rag import buscar_guias

SYSTEM_PROMPT = (Path(__file__).with_name("system_prompt.md")).read_text(encoding="utf-8")
HERRAMIENTAS = [buscar_guias, buscar_web, leer_pagina_curso]
CITA = re.compile(r"\[(\d{1,2})\]")
NOMBRES = {"buscar_guias": "Guías internas (RAG)", "buscar_web": "Búsqueda web",
           "leer_pagina_curso": "Lectura de página"}


def crear_modelo():
    from langchain_google_genai import ChatGoogleGenerativeAI
    return ChatGoogleGenerativeAI(model=config.GEMINI_MODEL, temperature=0.3,
                                  max_retries=2, timeout=60)


@lru_cache(maxsize=1)
def agente():
    return create_agent(
        model=crear_modelo(),
        tools=HERRAMIENTAS,
        system_prompt=SYSTEM_PROMPT,
        checkpointer=db.checkpointer(),
        middleware=[
            # Límites por turno: evitan bucles de herramientas y controlan costo/latencia.
            ModelCallLimitMiddleware(run_limit=8, exit_behavior="end"),
            ToolCallLimitMiddleware(run_limit=8),
            ToolCallLimitMiddleware(tool_name="buscar_web", run_limit=2),
            ToolCallLimitMiddleware(tool_name="leer_pagina_curso", run_limit=3),
        ],
        name="rumbo",
    )


def texto(mensaje) -> str:
    contenido = mensaje.content
    if isinstance(contenido, str):
        return contenido
    return "".join(b.get("text", "") if isinstance(b, dict) else str(b) for b in contenido)


def turnos(mensajes: list) -> list[dict]:
    """Convierte el estado del checkpointer en mensajes para la interfaz,
    con las fuentes RAG y las herramientas usadas en cada respuesta."""
    salida, fuentes, usadas = [], [], []
    for m in mensajes:
        if isinstance(m, HumanMessage):
            salida.append({"rol": "usuario", "texto": texto(m)})
            fuentes, usadas = [], []
        elif isinstance(m, ToolMessage):
            if m.name not in usadas:
                usadas.append(m.name)
            if m.name == "buscar_guias" and isinstance(m.artifact, list):
                fuentes.extend(m.artifact)
        elif isinstance(m, AIMessage) and not m.tool_calls and texto(m).strip():
            item = {"rol": "asistente", "texto": texto(m), "fuentes": fuentes,
                    "herramientas": [NOMBRES.get(u, u) for u in usadas]}
            citas = {int(n) for n in CITA.findall(item["texto"])}
            if citas - {f["n"] for f in fuentes}:  # cita sin pasaje recuperado: alucinación
                item["aviso"] = ("Esta respuesta incluye citas [n] que no corresponden a pasajes "
                                 "recuperados en este turno. Tómalas como no verificadas.")
            salida.append(item)
            fuentes, usadas = [], []
    return salida


def config_hilo(thread_id: str, user_id: str) -> dict:
    return {"configurable": {"thread_id": thread_id}, "metadata": {"user_id": user_id},
            "recursion_limit": 30}


def historial(thread_id: str, user_id: str) -> list[dict]:
    estado = agente().get_state(config_hilo(thread_id, user_id))
    return turnos(estado.values.get("messages", []) if estado and estado.values else [])


def responder(thread_id: str, user_id: str, mensaje: str) -> dict:
    resultado = agente().invoke({"messages": [HumanMessage(mensaje)]},
                                config_hilo(thread_id, user_id))
    mensajes = resultado["messages"]
    ultimo = max(i for i, m in enumerate(mensajes) if isinstance(m, HumanMessage))
    respuesta = turnos(mensajes[ultimo:])
    if len(respuesta) > 1:
        return respuesta[-1]
    return {"rol": "asistente", "fuentes": [], "herramientas": [],
            "texto": "No pude completar la respuesta dentro de los límites de uso. "
                     "Intenta con una pregunta más concreta."}
