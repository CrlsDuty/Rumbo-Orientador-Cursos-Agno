"""Agente, API Agents/Sessions y autenticación de la interfaz propia."""
from autenticacion import crear_autenticacion, proteger
from configuracion import BASE, DATOS, MODELO, comprobar_clave
from agno.agent import Agent
from agno.db.sqlite import SqliteDb
from agno.models.google import Gemini
from google.genai.types import HttpOptions, HttpRetryOptions
from agno.os import AgentOS
from agno.tools.duckduckgo import DuckDuckGoTools
from conocimiento import crear_conocimiento
from herramientas import leer_pagina_curso

db = SqliteDb(db_file=str(DATOS / "sesiones.db"))
agente = Agent(
    id="orientador-cursos",
    name="Orientador de cursos",
    model=Gemini(
        id=MODELO,
        client_params={"http_options": HttpOptions(
            timeout=40000,
            retry_options=HttpRetryOptions(
                attempts=3,
                initial_delay=1,
                max_delay=4,
                exp_base=2,
                http_status_codes=[408, 429, 500, 502, 503, 504],
            ),
        )},
    ),
    db=db,
    knowledge=crear_conocimiento(),
    search_knowledge=True,
    tools=[
        DuckDuckGoTools(enable_news=False, fixed_max_results=5),
        leer_pagina_curso,
    ],
    instructions=(BASE / "instrucciones.md").read_text(encoding="utf-8"),
    add_history_to_context=True,
    num_history_runs=5,
    add_datetime_to_context=True,
    markdown=True,
)
base_app, cuentas = crear_autenticacion(DATOS)
agent_os = AgentOS(agents=[agente], db=db, base_app=base_app,
                   cors_allowed_origins=["http://localhost:3000", "http://127.0.0.1:3000"])
app = agent_os.get_app()
proteger(app, cuentas)

if __name__ == "__main__":
    comprobar_clave()
    agent_os.serve(app=app, host="localhost", port=7777)
