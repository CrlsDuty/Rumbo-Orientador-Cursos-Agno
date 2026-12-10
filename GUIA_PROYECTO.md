# Rumbo: guía para la entrega de IA

## Qué se implementó

La página de `http://localhost:7777/docs` es Swagger: permite consultar y probar
la API del servidor. La interfaz propia es **Rumbo**, en `http://localhost:3000`.
El frontend se construyó en `agent-ui/src/components/rumbo/Rumbo.tsx`, sobre el
proyecto Next.js existente. Los componentes originales de Agent UI se conservan
como referencia y su licencia sigue incluida.

Requisitos del docente:

- **UI propia:** diseño en español, registro, login, logout, chat, historial,
  renombrar y eliminar conversaciones, adaptación a pantallas pequeñas.
- **Autenticación:** cuentas en SQLite, contraseñas derivadas con scrypt y sal
  aleatoria, JWT firmado en cookie HttpOnly y SameSite Strict, vigencia de 8 horas,
  revocación al cerrar sesión y límite de intentos. No se guarda el token en
  localStorage. La clave de Gemini permanece en Python.
- **API Agents:** se consultan agentes y se ejecutan conversaciones por HTTP.
- **API Sessions:** creación, listado paginado, lectura del historial,
  actualización del nombre y eliminación. Agno conserva el historial en SQLite.
- **Eventos:** parser SSE incremental y panel en vivo, con últimos 200 eventos
  de la respuesta actual. Maneja texto, herramientas, errores y cancelaciones.
- **Opcional VectorDB:** ya existe ChromaDB persistente en `data/chroma`, con
  embeddings de Gemini. No hace falta añadir PostgreSQL para cumplir la opción.

## Cómo iniciar

1. Mantén tu `GOOGLE_API_KEY` en `.env`.
2. Si no cargaste las guías o las cambiaste, ejecuta `1_CARGAR_CONOCIMIENTOS.cmd`.
3. Ejecuta `INICIAR_PROYECTO.cmd`. Inicia ambos servicios en segundo plano y abre
   `http://localhost:3000`. Los diagnósticos se guardan en `data/*.log`.
   Si hay una compilación, usa esa versión; para desarrollar cambios usa `pnpm dev`.
4. Pulsa **Crear cuenta**. Usa tu correo como identificador y una contraseña de
   al menos 10 caracteres. El proyecto local no envía correos de verificación.
5. Envía una consulta y abre **Eventos** en la esquina superior derecha.

Para cerrar los servicios iniciados por este acceso, usa `DETENER_PROYECTO.cmd`.
Si los iniciaste en terminales, detén cada uno con Ctrl+C.

También puedes iniciar por separado con `2_INICIAR_AGENTE.cmd` y
`3_ABRIR_CHAT.cmd`, o desde dos terminales:

```powershell
.\.venv\Scripts\python.exe agente.py
```

```powershell
cd agent-ui
pnpm dev
```

Si estaba abierto el servidor anterior a esta actualización, ciérralo antes de
arrancar el nuevo. El acceso de un solo clic comprueba que exista `/auth/register`.
La aplicación ya no usa el chat público de os.agno.com.

## Recorrido de una pregunta

1. El usuario se registra con `POST /auth/register` o entra con `POST /auth/login`.
   El servidor devuelve la identidad y establece una cookie HttpOnly.
2. Next.js reenvía `/api/*` a `http://localhost:7777/*`. Navegador y frontend
   comparten origen; la cookie viaja automáticamente.
3. `GET /agents` descubre el orientador. Agno verifica el JWT y sus permisos.
4. `POST /sessions` crea una conversación y devuelve `session_id`.
5. `POST /agents/orientador-cursos/runs` envía `message`, `session_id` y
   `stream=true` como formulario.
6. El servidor devuelve `Content-Type: text/event-stream`. La conexión permanece
   abierta y transporta múltiples eventos, no una sola respuesta JSON.
   Next.js tiene `compress: false` para que gzip no retenga los fragmentos SSE.
7. El frontend acumula `RunContent` y actualiza el texto. Los eventos de
   herramientas muestran consultas. `RunCompleted` confirma el final.
8. `GET /sessions` actualiza la barra lateral. Al abrir una conversación,
   `GET /sessions/{session_id}/runs` recupera las preguntas y respuestas.

## Formato y manejo de eventos

Ejemplo didáctico, no una respuesta grabada del proveedor:

```text
event: RunStarted
data: {"event":"RunStarted","session_id":"...","run_id":"..."}

event: RunContent
data: {"event":"RunContent","content":"Para comenzar con Python..."}

event: RunCompleted
data: {"event":"RunCompleted","content":"Para comenzar con Python..."}

```

Cada evento termina con una línea vacía. Un paquete de red puede contener medio
evento o varios eventos; por eso no se debe intentar analizar cada paquete como
un JSON completo. `TextDecoder` conserva caracteres UTF-8 fragmentados y el parser
mantiene los frames incompletos hasta recibir el separador.

- `RunStarted`: comienza la ejecución.
- `RunContent`: fragmento que se concatena a la respuesta.
- `ToolCallStarted` y `ToolCallCompleted`: inicio y fin de una herramienta.
- `RunCompleted`: fin; el contenido completo reemplaza los fragmentos para evitar
  duplicación. Si hubo cancelación o fallo, no se presenta como éxito.
- `RunError`: el servidor informa un error, incluso después de un HTTP 200.
- `RunCancelled`: ejecución cancelada.
- `RunPaused`: requiere una aprobación; se avisa que esta UI no implementa ese
  flujo. El orientador actual no configura herramientas con aprobaciones.

**Detener** aborta la solicitud del navegador. La ruta SSE normal de Agno cancela
el trabajo cuando el cliente se desconecta. La UI marca el intento interrumpido;
puedes abrir de nuevo la conversación para revisar lo que alcanzó a persistirse.
Si la conexión termina sin un evento terminal, se muestra un aviso.

## API de sesiones utilizada

- `GET /sessions?type=agent&component_id=orientador-cursos`: listado del usuario.
- `POST /sessions`: crea conversación; cuerpo JSON con `agent_id` y `session_name`.
- `GET /sessions/{id}/runs?type=agent`: historial.
- `PATCH /sessions/{id}?type=agent`: cambia `session_name`.
- `DELETE /sessions/{id}?type=agent`: elimina la conversación.

Si el agente informa `db_id`, el frontend también lo envía para seleccionar la
base correcta. El usuario se identifica mediante el claim `sub` del JWT. Agno
aplica `user_isolation=True`: un `user_id` manipulado en el navegador no permite
leer ni escribir conversaciones ajenas. Las conversaciones anteriores sin cuenta
no se asignan automáticamente a un usuario nuevo.

La cookie sirve también al visitar Swagger desde el mismo navegador después de
iniciar sesión. Swagger y el esquema OpenAPI permanecen visibles sin login; los
datos y operaciones necesitan autenticación. Los usuarios tienen únicamente
permisos para agentes y sesiones, sin permisos administrativos.

## Datos y alcance

- `data/usuarios.db`: cuentas y accesos activos.
- `data/.auth-secret`: secreto de firma generado automáticamente. No compartir.
- `data/sesiones.db`: conversaciones Agno.
- `data/conocimientos.db`: metadatos de documentos.
- `data/chroma/`: índice vectorial.

La carpeta `data/` y `.env` están excluidas por `.gitignore`. Conserva el secreto
entre reinicios; eliminarlo invalida las cookies existentes. Esta entrega usa
autenticación local para clase: no incluye recuperación de contraseña ni
verificación por correo. Para un despliegue público se debe configurar HTTPS,
`AUTH_COOKIE_SECURE=true` y el origen público en `AUTH_ALLOWED_ORIGINS`.

## Demostración sugerida

1. Crear una cuenta e iniciar sesión.
2. Preguntar: «¿Qué datos necesitas para recomendarme un curso?». Abrir Eventos
   y explicar inicio, fragmentos y finalización.
3. En una conversación nueva: «Quiero aprender análisis de datos con Python.
   No he programado, tengo cinco horas semanales, presupuesto cero y prefiero
   español. Consulta tus guías y verifica hasta tres cursos».
4. Revisar herramientas y fuentes; cambiar el tiempo a dos horas semanales para
   demostrar el contexto de la misma sesión.
5. Recargar, abrir el historial y renombrar la conversación.
6. Cerrar sesión y entrar con otra cuenta: el historial debe estar separado.

Las respuestas reales requieren conexión, una clave habilitada y cuota Gemini.
Un límite 429 debe mostrarse como error; no significa que falle el login o que
las sesiones no se guarden.

## Verificación técnica

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
cd agent-ui
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

Las pruebas Python usan bases temporales: no modifican cuentas ni conversaciones
reales. Las pruebas del parser ejercitan eventos divididos entre paquetes,
caracteres UTF-8 y respuestas incompletas.

Verificación realizada el 26 de octubre de 2026: 8 pruebas de API y autenticación,
4 pruebas del parser, revisión de tipos, lint y compilación correctas. Se comprobó
en Brave el login, una respuesta real de Gemini con eventos SSE, el cambio de
nombre y la recuperación del historial después de recargar.

## Referencias oficiales

- [API de AgentOS](https://docs.agno.com/reference-api/overview)
- [Uso de Agents y sesiones por HTTP](https://docs.agno.com/agent-os/using-the-api)
- [Eventos de ejecución](https://docs.agno.com/agents/running-agents)
- [Lectura del historial de sesiones](https://docs.agno.com/reference-api/schema/sessions/get-session-runs)

El contrato se comprobó también contra `/openapi.json` y el código de Agno 3.1.7
instalado en este proyecto.
