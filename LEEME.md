# Rumbo · Orientador de cursos

Proyecto de IA con Agno, Gemini, ChromaDB y una interfaz propia en Next.js.
Incluye registro, login, conversaciones por usuario y visualización de eventos SSE.

## Inicio rápido

1. Guarda tu GOOGLE_API_KEY en .env.
2. Si es la primera vez, ejecuta 1_CARGAR_CONOCIMIENTOS.cmd.
3. Ejecuta INICIAR_PROYECTO.cmd.
4. Abre http://localhost:3000 y crea tu cuenta.

La documentación de la API está en http://localhost:7777/docs.
Lee GUIA_PROYECTO.md para entender Agents, Sessions, autenticación, eventos y la demostración de clase.

## Instalación en otro computador

Requiere Python 3.12, Node.js y pnpm. No copies .venv ni node_modules.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
cd agent-ui
pnpm install --frozen-lockfile
```

Configura la clave en .env antes de cargar conocimientos o iniciar el agente.
Nunca compartas .env ni la carpeta data. Los precios y detalles de los cursos deben
verificarse en sus fuentes; las guías internas son material didáctico del proyecto.
