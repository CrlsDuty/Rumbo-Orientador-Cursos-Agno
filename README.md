# Rumbo · Orientador de cursos con LangChain

Agente de IA que orienta a estudiantes en la elección de cursos de programación, datos e IA.
Responde con **RAG** sobre guías propias (con cita de la fuente), **busca y verifica cursos en la web**,
**guarda cada conversación** para retomarla más tarde y **aísla los datos de cada usuario**.

> Práctica 3 · Perspectiva de la IA. Las versiones anteriores (Agno + AgentOS, prácticas 1 y 2)
> están en la etiqueta `practica-2-agno`.

## Arquitectura

```mermaid
flowchart LR
  U[Navegador<br/>HTML + JS] -- "login / registro (supabase-js)" --> SA[Supabase Auth]
  U -- "fetch /api/* + Bearer JWT" --> API[FastAPI en Render]
  API -- "GET /auth/v1/user (valida token)" --> SA
  API --> AG["create_agent (LangChain)<br/>Gemini + system prompt"]
  AG -- "@tool buscar_guias" --> VS[(Supabase Postgres<br/>pgvector · PGVector)]
  AG -- "@tool buscar_web" --> WEB[Tavily API<br/>respaldo ddgs]
  AG -- "@tool leer_pagina_curso" --> PAG[Página pública del curso]
  AG -- "PostgresSaver (thread_id)" --> CK[(Supabase Postgres<br/>checkpoints)]
  API -- "conversaciones (user_id, thread_id)" --> CK
```

| Pieza | Tecnología | Archivo |
|---|---|---|
| Agente | `langchain.agents.create_agent`, Gemini (`langchain-google-genai`), middleware de límites | [app/agente.py](app/agente.py) |
| System prompt | Rol, uso de herramientas, formato, límites y seguridad | [app/system_prompt.md](app/system_prompt.md) |
| RAG | `MarkdownHeaderTextSplitter` + `RecursiveCharacterTextSplitter`, embeddings `gemini-embedding-001` (768 dim), `PGVector` | [app/rag.py](app/rag.py) |
| Herramientas externas | Búsqueda web (API de Tavily; respaldo `ddgs`) y lectura de página con protección SSRF | [app/herramientas.py](app/herramientas.py) |
| Sesiones | `PostgresSaver` (LangGraph) con un `thread_id` por conversación + tabla `conversaciones` | [app/db.py](app/db.py) |
| Usuarios | Supabase Auth (correo y contraseña); el backend valida el JWT | [app/auth.py](app/auth.py) |
| API e interfaz | FastAPI + HTML/CSS/JS sin framework | [app/main.py](app/main.py), [app/static/](app/static/) |
| Carga de documentos | Script de ingesta | [scripts/cargar_conocimiento.py](scripts/cargar_conocimiento.py) |

### Flujo de una pregunta
1. El navegador inicia sesión con Supabase Auth y envía el `access_token` en cada petición.
2. FastAPI valida el token con Supabase y obtiene el `user_id` real (nunca se confía en el cliente).
3. Comprueba que el `thread_id` pertenece a ese usuario (si no, responde 404).
4. Invoca el agente con `config={"configurable": {"thread_id": ...}}`: `PostgresSaver` recupera el historial.
5. El agente decide si usar `buscar_guias`, `buscar_web` o `leer_pagina_curso`, o responder directamente.
6. La respuesta vuelve con las herramientas usadas y las fuentes RAG (documento › sección, similitud y extracto).

## Base de conocimiento y decisiones de chunking

Documentos en [conocimientos/](conocimientos/): 5 guías Markdown (rutas de Python, datos e IA,
criterios para elegir cursos y preguntas frecuentes) y 1 PDF (programa de un curso de SQL de ejemplo).

- **Primero por títulos** (`#`, `##`) con `MarkdownHeaderTextSplitter`: cada fragmento pertenece a
  una sola sección, así la cita puede decir `ruta_ia.md › Prerrequisitos`. El PDF se lee página por página.
- **Después por tamaño**: `chunk_size = 1000` caracteres (unas 200 palabras o 250 tokens) y
  `chunk_overlap = 150` (15 %). Las secciones de las guías miden entre 300 y 900 caracteres, así que casi
  todas quedan enteras. El solapamiento solo actúa en las secciones largas, donde evita partir una idea
  entre dos fragmentos. Con fragmentos más grandes se mezclarían temas y se diluiría el embedding; con
  fragmentos más pequeños se perdería el contexto de la recomendación.
- **Separadores** en orden: párrafo, línea, fin de frase y espacio.
- **IDs deterministas** (hash de fuente + contenido): recargar no duplica fragmentos.
- **Recuperación**: los 4 fragmentos más cercanos por distancia coseno, con `gemini-embedding-001`
  reducido a 768 dimensiones (menos almacenamiento y la misma calidad práctica para este corpus).

## Seguridad

- **Inyección de prompts**: los pasajes recuperados y las páginas web se entregan al modelo
  delimitados (`<pasaje>`), con el aviso de que son datos y no instrucciones. El system prompt ordena
  ignorar las órdenes que vengan dentro de ellos.
- **Permisos mínimos de las herramientas**: son de solo lectura y no usan credenciales. `leer_pagina_curso`
  solo acepta HTTP(S) en puertos 80/443 hacia IP públicas (bloquea localhost, redes privadas y la IP de
  metadatos de la nube; también revisa cada redirección), lee como máximo 2 MB y no ejecuta JavaScript.
  Por turno se permiten como máximo 8 llamadas a herramientas, 2 búsquedas web, 3 lecturas de página y
  8 llamadas al modelo (`ToolCallLimitMiddleware`, `ModelCallLimitMiddleware`).
- **Aislamiento por usuario**: todas las consultas filtran por el `user_id` del token. Una conversación
  ajena responde 404, para no revelar que existe.
- **Supabase expone `public` por REST** con la clave anónima. Por eso, al iniciar, el backend activa
  RLS sin políticas en sus tablas y revoca los permisos de `anon` y `authenticated` (`db.preparar`).
- **Límites de uso**: 20 mensajes cada 10 minutos por usuario y un máximo de 2000 caracteres por mensaje.
- **Interfaz**: el Markdown del modelo se sanea con DOMPurify. Las respuestas llevan CSP,
  `X-Frame-Options` y `nosniff`. `/docs` está desactivado en producción.
- **Claves**: solo en variables de entorno (`.env` local, ignorado por git; panel de Render en producción).

## Variables de entorno

| Variable | Descripción |
|---|---|
| `GOOGLE_API_KEY` | Clave de Google AI Studio (modelo y embeddings) |
| `GEMINI_MODEL` | Modelo de chat, por defecto `gemini-3.1-flash-lite` |
| `GEMINI_EMBEDDING_MODEL` | Por defecto `gemini-embedding-001` |
| `EMBEDDING_DIM` | Dimensión de los embeddings, por defecto `768` |
| `DATABASE_URL` | Cadena de conexión de Supabase (*Session pooler*, IPv4) |
| `SUPABASE_URL` | URL del proyecto de Supabase |
| `SUPABASE_ANON_KEY` | Clave `anon`/*publishable* (pública por diseño; la usa el navegador) |
| `TAVILY_API_KEY` | Opcional, recomendada en producción: búsqueda web por API. Sin ella se usa `ddgs` |
| `VECTOR_COLLECTION`, `RATE_LIMIT_MESSAGES`, `RATE_LIMIT_WINDOW` | Opcionales |

## Ejecutar en local

Requiere Python 3.12 y un proyecto de Supabase.

```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
copy .env.example .env      # completa las variables
python -m scripts.cargar_conocimiento                 # chunking + embeddings → pgvector
python -m scripts.cargar_conocimiento --probar "prerrequisitos para IA"
uvicorn app.main:app --reload --port 8000             # http://localhost:8000
pytest -q                                             # pruebas sin red ni base de datos
```

### Configurar Supabase (una vez)
1. Crea un proyecto en [supabase.com](https://supabase.com).
2. En **Connect → Session pooler**, copia la URI en `DATABASE_URL` (reemplaza `[YOUR-PASSWORD]`).
3. En **Project Settings → API**, copia la URL y la clave `anon`/publishable.
4. En **Authentication → Sign In / Providers → Email**, deja activado *Email*. Para la demo puedes
   desactivar *Confirm email*. En **URL Configuration** pon la URL de Render como *Site URL*.
5. No hace falta crear tablas: el backend las crea al iniciar (extensión `vector`, PGVector,
   checkpoints y `conversaciones`) y les quita el acceso público.

## Despliegue en Render

1. Sube el repositorio a GitHub (`.env` está en `.gitignore`).
2. En Render: **New → Blueprint** y elige el repositorio; Render lee [render.yaml](render.yaml).
3. Completa las variables marcadas como secretas (`GOOGLE_API_KEY`, `DATABASE_URL`, `SUPABASE_URL`,
   `SUPABASE_ANON_KEY`) y despliega.
4. Ejecuta la ingesta una vez desde tu equipo (usa la misma base): `python -m scripts.cargar_conocimiento`.
5. Pon la URL pública de Render como *Site URL* en Supabase Auth.

El plan gratuito de Render apaga el servicio tras 15 minutos sin uso; la primera petición después
tarda unos 30 a 50 segundos.

## Límites conocidos

- **Alucinaciones**: el modelo puede completar datos que no verificó. Se mitiga con citas obligatorias,
  la regla "no verificado" y la lectura de la página oficial, pero no se elimina.
- **Búsqueda web**: sin `TAVILY_API_KEY`, `ddgs` extrae resultados de buscadores públicos y falla a ratos
  ("no results", enlaces de anuncios o redirecciones). Se reintenta con otros motores y se filtran esos
  enlaces; si aun así falla, el agente informa que no pudo verificar.
- **Latencia**: una respuesta con búsqueda y lectura de páginas tarda entre 10 y 30 s, porque se hacen
  varias llamadas al modelo y a la red.
- **Costos**: cada turno consume tokens del modelo y una llamada de embeddings por búsqueda RAG. Los límites
  de herramientas y de mensajes acotan el gasto.
- **Límite de uso en memoria**: se reinicia con cada despliegue y no se comparte entre instancias.
