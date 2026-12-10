export type AgentEvent = {
  event: string
  content?: unknown
  session_id?: string
  run_id?: string
  tool?: {
    tool_name?: string
    tool_call_id?: string
    tool_call_error?: boolean
  }
  [key: string]: unknown
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message)
  }
}

export async function request(path: string, options: RequestInit = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    cache: 'no-store',
    credentials: 'same-origin'
  })
  if (!response.ok) {
    let message = 'No se pudo completar la solicitud.'
    try {
      const body = await response.json()
      if (typeof body.detail === 'string') message = body.detail
      else if (Array.isArray(body.detail))
        message = 'Revisa los campos del formulario.'
    } catch {
      /* El servidor puede devolver HTML si está detenido. */
    }
    throw new ApiError(message, response.status)
  }
  return response
}

export async function json<T>(path: string, options?: RequestInit): Promise<T> {
  return (await request(path, options)).json()
}

export function body(data: unknown): RequestInit {
  return {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }
}

/** Conserva frames incompletos entre paquetes de red. */
export function createSSEParser(onEvent: (event: AgentEvent) => void) {
  let buffer = ''
  const dispatch = (frame: string) => {
    const lines = frame.split(/\r?\n/)
    const name = lines
      .find((line) => line.startsWith('event:'))
      ?.slice(6)
      .trim()
    const data = lines
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
    if (!data || data === '[DONE]') return
    const parsed = JSON.parse(data)
    const payload =
      parsed.data !== undefined
        ? typeof parsed.data === 'string'
          ? JSON.parse(parsed.data)
          : parsed.data
        : parsed
    onEvent({
      ...payload,
      event: payload.event || parsed.event || name || 'message'
    })
  }
  return {
    push(text: string) {
      buffer += text
      let match = /\r?\n\r?\n/.exec(buffer)
      while (match?.index !== undefined) {
        dispatch(buffer.slice(0, match.index))
        buffer = buffer.slice(match.index + match[0].length)
        match = /\r?\n\r?\n/.exec(buffer)
      }
    },
    finish() {
      if (buffer.trim())
        throw new Error(
          'La conexión terminó con un evento incompleto. Abre la conversación para recuperar lo que se guardó.'
        )
    }
  }
}

export async function readEvents(
  response: Response,
  onEvent: (event: AgentEvent) => void
) {
  if (!response.body)
    throw new Error('El navegador no pudo leer la respuesta en vivo.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = createSSEParser(onEvent)
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      parser.push(decoder.decode(value, { stream: true }))
    }
    parser.push(decoder.decode())
    parser.finish()
  } finally {
    reader.releaseLock()
  }
}
