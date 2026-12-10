'use client'

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Compass,
  GraduationCap,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
  Activity,
  Library
} from 'lucide-react'
import Link from 'next/link'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AgentEvent,
  ApiError,
  body,
  json,
  readEvents,
  request
} from '@/lib/orientador-api'
import Documentos from './Documentos'

type User = { id: string; name: string; email: string }
type Agent = { id: string; name: string; db_id?: string }
type Session = { session_id: string; session_name?: string }
type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  status?: string
  tools?: string[]
}
type Run = {
  run_id: string
  run_input?: unknown
  input?: unknown
  content?: unknown
  status?: string
  tools?: { tool_name?: string }[]
}
type EventLog = { id: number; name: string; time: string; detail: string }
const prompts = [
  {
    icon: '01',
    title: 'Empiezo desde cero',
    text: 'Quiero aprender Python desde cero. Tengo 5 horas semanales, presupuesto cero y prefiero cursos en español.'
  },
  {
    icon: '02',
    title: 'Quiero dar el siguiente paso',
    text: 'Ya sé Python básico y quiero aprender análisis de datos. Tengo 4 horas semanales, presupuesto cero y prefiero español.'
  },
  {
    icon: '03',
    title: 'Explorar inteligencia artificial',
    text: 'Quiero iniciarme en inteligencia artificial. Sé programar en Python, tengo 6 horas semanales, presupuesto cero y prefiero español.'
  }
]

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value))
    return value
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('\n')
  if (value && typeof value === 'object' && 'input_content' in value)
    return text(value.input_content)
  return ''
}
function errorText(error: unknown) {
  return error instanceof TypeError
    ? 'No se pudo conectar con el servidor. Comprueba que esté iniciado.'
    : error instanceof Error
      ? error.message
      : 'Ocurrió un error. Intenta de nuevo.'
}

export default function Rumbo() {
  const [user, setUser] = useState<User | null>(null)
  const [checking, setChecking] = useState(true)
  const [register, setRegister] = useState(false)
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [agents, setAgents] = useState<Agent[]>([])
  const [agentId, setAgentId] = useState('')
  const [sessions, setSessions] = useState<Session[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [page, setPage] = useState(1)
  const [active, setActive] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [events, setEvents] = useState<EventLog[]>([])
  const [showEvents, setShowEvents] = useState(false)
  const [showDocs, setShowDocs] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [rename, setRename] = useState<Session | null>(null)
  const [deleteSession, setDeleteSession] = useState<Session | null>(null)
  const [sessionName, setSessionName] = useState('')
  const [mutation, setMutation] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const cancelled = useRef(false)
  const submitting = useRef(false)
  const generation = useRef(0)
  const eventCount = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  const selectedAgent = agents.find((agent) => agent.id === agentId)
  const params = useCallback(
    () =>
      new URLSearchParams({
        type: 'agent',
        ...(selectedAgent?.db_id ? { db_id: selectedAgent.db_id } : {})
      }),
    [selectedAgent?.db_id]
  )

  const handleError = useCallback((cause: unknown) => {
    if (cause instanceof ApiError && cause.status === 401) {
      generation.current++
      setUser(null)
      setMessages([])
      setSessions([])
      setActive(null)
      setEvents([])
      setAuthError('Tu sesión terminó. Inicia sesión de nuevo.')
    } else setError(errorText(cause))
  }, [])
  const loadSessions = useCallback(
    async (nextPage = 1) => {
      const version = generation.current
      const query = params()
      query.set('component_id', agentId)
      query.set('limit', '30')
      query.set('page', String(nextPage))
      const result = await json<{
        data: Session[]
        meta?: { total_pages?: number }
      }>(`/sessions?${query}`)
      if (version !== generation.current) return
      setSessions((current) =>
        nextPage === 1 ? result.data : [...current, ...result.data]
      )
      setPage(nextPage)
      setHasMore(
        result.meta?.total_pages
          ? nextPage < result.meta.total_pages
          : result.data.length === 30
      )
    },
    [agentId, params]
  )

  useEffect(() => {
    json<User>('/auth/me')
      .then(setUser)
      .catch((cause) => {
        if (!(cause instanceof ApiError && cause.status === 401))
          setAuthError(errorText(cause))
      })
      .finally(() => setChecking(false))
    return () => {
      controller.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (!user) return
    let ignore = false
    json<Agent[]>('/agents')
      .then((items) => {
        if (ignore) return
        setAgents(items)
        setAgentId(
          items.find((item) => item.id === 'orientador-cursos')?.id ||
            items[0]?.id ||
            ''
        )
        if (!items.length)
          setError('No hay agentes disponibles en el servidor.')
      })
      .catch(handleError)
    return () => {
      ignore = true
    }
  }, [user, handleError])
  useEffect(() => {
    if (user && agentId) loadSessions().catch(handleError)
  }, [user, agentId, loadSessions, handleError])
  useEffect(() => {
    end.current?.scrollIntoView({
      behavior: busy ? 'instant' : 'smooth',
      block: 'end'
    })
  }, [messages, busy])

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthBusy(true)
    setAuthError('')
    const form = new FormData(event.currentTarget)
    try {
      const logged = await json<User>(
        register ? '/auth/register' : '/auth/login',
        {
          method: 'POST',
          ...body({
            email: form.get('email'),
            password: form.get('password'),
            ...(register ? { name: form.get('name') } : {})
          })
        }
      )
      setUser(logged)
      setError('')
      setAgents([])
      setAgentId('')
    } catch (cause) {
      setAuthError(errorText(cause))
    } finally {
      setAuthBusy(false)
    }
  }
  async function logout() {
    try {
      await request('/auth/logout', { method: 'POST' })
      generation.current++
      controller.current?.abort()
      setUser(null)
      setActive(null)
      setMessages([])
      setSessions([])
      setEvents([])
      setShowDocs(false)
      setDraft('')
      setError('')
      setAgents([])
      setAgentId('')
    } catch (cause) {
      handleError(cause)
    }
  }
  async function openSession(id: string) {
    if (busy || submitting.current) return
    const version = ++generation.current
    setLoading(true)
    setError('')
    setMobile(false)
    try {
      const runs = await json<Run[]>(
        `/sessions/${encodeURIComponent(id)}/runs?${params()}`
      )
      if (version !== generation.current) return
      setMessages(
        runs.flatMap((run) => [
          {
            id: `${run.run_id}-user`,
            role: 'user' as const,
            content: text(run.run_input ?? run.input)
          },
          {
            id: run.run_id,
            role: 'assistant' as const,
            content: text(run.content),
            status: run.status,
            tools: run.tools?.map((tool) => tool.tool_name || 'Herramienta')
          }
        ])
      )
      setActive(id)
      setEvents([])
    } catch (cause) {
      if (version === generation.current) handleError(cause)
    } finally {
      if (version === generation.current) setLoading(false)
    }
  }
  function newChat() {
    if (busy || submitting.current) return
    generation.current++
    setLoading(false)
    setActive(null)
    setMessages([])
    setEvents([])
    setDraft('')
    setError('')
    setMobile(false)
  }
  async function send(event?: FormEvent) {
    event?.preventDefault()
    const prompt = draft.trim()
    if (!prompt || busy || loading || !agentId || submitting.current) return
    submitting.current = true
    const aborter = new AbortController()
    controller.current = aborter
    cancelled.current = false
    let terminal = false
    let failure = false
    const assistantId = crypto.randomUUID()
    setBusy(true)
    setError('')
    setEvents([])
    eventCount.current = 0
    setDraft('')
    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), role: 'user', content: prompt },
      { id: assistantId, role: 'assistant', content: '', status: 'Enviando' }
    ])
    const update = (fn: (message: Message) => Message) =>
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId ? fn(message) : message
        )
      )
    try {
      let id = active
      if (!id) {
        const session = await json<Session>(`/sessions?${params()}`, {
          method: 'POST',
          ...body({ agent_id: agentId, session_name: prompt.slice(0, 70) }),
          signal: aborter.signal
        })
        id = session.session_id
        setActive(id)
      }
      const form = new FormData()
      form.set('message', prompt)
      form.set('session_id', id)
      form.set('stream', 'true')
      const response = await request(
        `/agents/${encodeURIComponent(agentId)}/runs`,
        { method: 'POST', body: form, signal: aborter.signal }
      )
      await readEvents(response, (item: AgentEvent) => {
        const name = item.event
        const tool = item.tool?.tool_name
        setEvents((current) => [
          ...current.slice(-199),
          {
            id: ++eventCount.current,
            name,
            time: new Date().toLocaleTimeString('es-CO'),
            detail:
              tool ||
              (name === 'RunContent'
                ? `${text(item.content).length} caracteres recibidos`
                : name === 'RunError'
                  ? text(item.content)
                  : '')
          }
        ])
        if (name === 'RunStarted')
          update((message) => ({
            ...message,
            status: 'Preparando tu orientación'
          }))
        if (name === 'RunContent')
          update((message) => ({
            ...message,
            content: message.content + text(item.content),
            status: 'Escribiendo'
          }))
        if (name === 'ToolCallStarted')
          update((message) => ({
            ...message,
            tools: [...(message.tools || []), tool || 'Herramienta'],
            status: `Consultando ${tool || 'una herramienta'}`
          }))
        if (name === 'ToolCallCompleted')
          update((message) => ({
            ...message,
            status: item.tool?.tool_call_error
              ? 'Una herramienta falló; el agente continuará'
              : 'Preparando la respuesta'
          }))
        if (name === 'RunCancelled') {
          cancelled.current = true
          terminal = true
          update((message) => ({ ...message, status: 'Interrumpida' }))
        }
        if (name === 'RunError') {
          terminal = true
          failure = true
          setError(
            text(item.content) || 'El agente no pudo completar la respuesta.'
          )
          update((message) => ({ ...message, status: 'Error' }))
        }
        if (name === 'RunPaused') {
          terminal = true
          update((message) => ({ ...message, status: 'En pausa' }))
          setError(
            'El agente pidió una aprobación. Esta interfaz no gestiona aprobaciones; revisa la configuración del agente.'
          )
        }
        if (name === 'RunCompleted') {
          terminal = true
          update((message) => ({
            ...message,
            content: text(item.content) || message.content,
            status: failure
              ? 'Error'
              : cancelled.current
                ? 'Interrumpida'
                : 'Completada'
          }))
        }
      })
      if (!terminal)
        throw new Error(
          'La conexión terminó antes de confirmar la respuesta. Abre esta conversación para recuperar lo que se guardó.'
        )
    } catch (cause) {
      if (
        cancelled.current ||
        (cause instanceof Error && cause.name === 'AbortError')
      )
        update((message) => ({ ...message, status: 'Interrumpida' }))
      else {
        update((message) => ({ ...message, status: 'Error' }))
        handleError(cause)
      }
    } finally {
      submitting.current = false
      controller.current = null
      setBusy(false)
      loadSessions().catch(handleError)
    }
  }
  async function mutateSession(event?: FormEvent) {
    event?.preventDefault()
    const target = rename || deleteSession
    if (!target || mutation) return
    setMutation(true)
    setError('')
    try {
      await request(
        `/sessions/${encodeURIComponent(target.session_id)}?${params()}`,
        rename
          ? { method: 'PATCH', ...body({ session_name: sessionName.trim() }) }
          : { method: 'DELETE' }
      )
      if (deleteSession && active === target.session_id) newChat()
      setRename(null)
      setDeleteSession(null)
      await loadSessions()
    } catch (cause) {
      handleError(cause)
    } finally {
      setMutation(false)
    }
  }

  if (checking)
    return (
      <main className="splash">
        <Compass size={36} />
        <p>Preparando tu espacio…</p>
      </main>
    )
  if (!user)
    return (
      <main className="auth-layout">
        <section className="auth-story">
          <Link className="brand" href="/">
            <span className="brand-icon">
              <Compass />
            </span>
            <span>
              rumbo<span className="brand-dot">.</span>
            </span>
          </Link>
          <div className="story-main">
            <span className="eyebrow">TU PRÓXIMO PASO EMPIEZA AQUÍ</span>
            <h1>
              Aprender algo nuevo.
              <br />
              <em>Encontrar tu rumbo.</em>
            </h1>
            <p>
              Un orientador que conecta tus metas con cursos que tienen sentido
              para ti.
            </p>
            <div className="path-art" aria-hidden="true">
              <span className="path-label path-start">
                <BookOpen size={18} /> Tu curiosidad
              </span>
              <div className="orbit orbit-one" />
              <div className="orbit orbit-two" />
              <span className="path-center">
                <Compass size={54} strokeWidth={1.2} />
              </span>
              <span className="path-label path-finish">
                <GraduationCap size={18} /> Tu siguiente nivel
              </span>
              <span className="path-spark">✧</span>
            </div>
            <div className="story-points">
              <span>
                <Check size={15} /> Cursos según tu perfil
              </span>
              <span>
                <Check size={15} /> Conversaciones guardadas
              </span>
              <span>
                <Check size={15} /> Fuentes que puedes consultar
              </span>
            </div>
          </div>
          <p className="story-footer">
            ORIENTADOR DE CURSOS · PROYECTO DE INTELIGENCIA ARTIFICIAL
          </p>
        </section>
        <section className="auth-panel">
          <div className="auth-card">
            <span className="small-label">UN ESPACIO PARA TU APRENDIZAJE</span>
            <h2>{register ? 'Crea tu cuenta' : 'Qué bueno verte por aquí'}</h2>
            <p>
              {register
                ? 'Guarda tus conversaciones y construye tu ruta, paso a paso.'
                : 'Entra para continuar explorando tu próximo curso.'}
            </p>
            <div className="auth-tabs">
              <button
                type="button"
                className={!register ? 'selected' : ''}
                onClick={() => {
                  setRegister(false)
                  setAuthError('')
                }}
              >
                Iniciar sesión
              </button>
              <button
                type="button"
                className={register ? 'selected' : ''}
                onClick={() => {
                  setRegister(true)
                  setAuthError('')
                }}
              >
                Crear cuenta
              </button>
            </div>
            <form onSubmit={authenticate} key={register ? 'register' : 'login'}>
              {register && (
                <label>
                  Tu nombre
                  <input
                    name="name"
                    autoComplete="name"
                    minLength={2}
                    maxLength={80}
                    placeholder="¿Cómo te llamas?"
                    required
                  />
                </label>
              )}
              <label>
                Correo electrónico
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  placeholder="tu@correo.com"
                  required
                />
              </label>
              <label>
                Contraseña
                <input
                  name="password"
                  type="password"
                  autoComplete={register ? 'new-password' : 'current-password'}
                  minLength={10}
                  maxLength={128}
                  placeholder={
                    register ? 'Mínimo 10 caracteres' : 'Tu contraseña'
                  }
                  required
                />
              </label>
              {authError && (
                <p className="error-box" role="alert">
                  {authError}
                </p>
              )}
              <button
                className="primary-button auth-submit"
                disabled={authBusy}
              >
                {authBusy ? (
                  <Loader2 className="spin" size={18} />
                ) : (
                  <>
                    {register ? 'Crear mi cuenta' : 'Entrar a mi espacio'}
                    <ArrowRight size={18} />
                  </>
                )}
              </button>
            </form>
            <p className="auth-note">
              <BookOpen size={15} /> Tus conversaciones quedan asociadas a tu
              cuenta.
            </p>
          </div>
          <p className="auth-footnote">Hecho para aprender con intención.</p>
        </section>
      </main>
    )

  return (
    <main className="workspace">
      {mobile && (
        <button
          className="sidebar-overlay"
          aria-label="Cerrar menú"
          onClick={() => setMobile(false)}
        />
      )}
      <aside className={`sidebar ${mobile ? 'is-open' : ''}`}>
        <Link className="brand" href="/">
          <span className="brand-icon">
            <Compass />
          </span>
          <span>
            rumbo<span className="brand-dot">.</span>
          </span>
        </Link>
        <span className="sidebar-subtitle">TU ORIENTADOR DE CURSOS</span>
        <button className="new-chat" onClick={newChat} disabled={busy}>
          <Plus size={18} /> Nueva conversación
        </button>
        <div className="sidebar-heading">
          <span>TUS CONVERSACIONES</span>
          <span>
            {sessions.length}
            {hasMore ? '+' : ''}
          </span>
        </div>
        <nav className="session-list" aria-label="Conversaciones guardadas">
          {sessions.length === 0 && (
            <p className="empty-sessions">
              Tu próxima pregunta puede ser el inicio de algo grande.
            </p>
          )}
          {sessions.map((session) => (
            <div
              className={`session-row ${active === session.session_id ? 'active' : ''}`}
              key={session.session_id}
            >
              <button
                className="session-open"
                disabled={busy}
                onClick={() => openSession(session.session_id)}
              >
                <MessageSquare size={15} />
                <span>{session.session_name || 'Nueva conversación'}</span>
              </button>
              <div className="session-actions">
                <button
                  title="Renombrar conversación"
                  aria-label={`Renombrar ${session.session_name || 'conversación'}`}
                  disabled={busy}
                  onClick={() => {
                    setRename(session)
                    setSessionName(session.session_name || '')
                  }}
                >
                  <Pencil size={13} />
                </button>
                <button
                  title="Eliminar conversación"
                  aria-label={`Eliminar ${session.session_name || 'conversación'}`}
                  disabled={busy}
                  onClick={() => setDeleteSession(session)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
          {hasMore && (
            <button
              className="load-more"
              onClick={() => loadSessions(page + 1).catch(handleError)}
            >
              Cargar más
            </button>
          )}
        </nav>
        <div className="sidebar-tip">
          <Sparkles size={18} />
          <p>Una buena ruta empieza con una buena pregunta.</p>
        </div>
        <div className="user-panel">
          <span className="avatar">{user.name.charAt(0).toUpperCase()}</span>
          <div>
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </div>
          <button
            title="Cerrar sesión"
            aria-label="Cerrar sesión"
            disabled={busy}
            onClick={logout}
          >
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      <section className="main-panel">
        <header className="topbar">
          <div>
            <button
              className="mobile-menu icon-button"
              aria-label="Abrir menú"
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </button>
            <span className="breadcrumb">Mi aprendizaje</span>
            <ChevronRight size={14} />
            <strong>Orientador de cursos</strong>
          </div>
          <div className="topbar-actions">
            <button
              className={`events-toggle ${showDocs ? 'selected' : ''}`}
              onClick={() => {
                setShowDocs(!showDocs)
                setShowEvents(false)
              }}
            >
              <Library size={15} /> Documentos
            </button>
            <button
              className={`events-toggle ${showEvents ? 'selected' : ''}`}
              onClick={() => {
                setShowEvents(!showEvents)
                setShowDocs(false)
              }}
            >
              <Activity size={15} /> Eventos <span>{events.length}</span>
            </button>
          </div>
        </header>
        <div className="agent-bar">
          <span className={`status-dot ${agentId ? '' : 'offline'}`} />
          <span>
            {agentId
              ? 'Tu orientador está disponible'
              : 'Conectando con el orientador…'}
          </span>
          {agents.length > 1 && (
            <select
              aria-label="Seleccionar agente"
              disabled={busy}
              value={agentId}
              onChange={(event) => {
                newChat()
                setAgentId(event.target.value)
              }}
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          )}
          <span className="agent-tag">ASISTIDO POR IA</span>
        </div>
        {error && (
          <div className="workspace-error" role="alert">
            <span>{error}</span>
            <button
              className="icon-button"
              aria-label="Cerrar aviso"
              onClick={() => setError('')}
            >
              <X size={16} />
            </button>
          </div>
        )}
        <div className="conversation-scroll">
          {loading ? (
            <div className="loading-state">
              <Loader2 className="spin" />
              <span>Recuperando tu conversación…</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-symbol">
                <Compass size={35} strokeWidth={1.4} />
              </div>
              <span className="eyebrow">CURIOSIDAD, CON DIRECCIÓN</span>
              <h1>
                Hola, {user.name.split(' ')[0]}.<br />
                ¿Hacia dónde quieres <em>crecer?</em>
              </h1>
              <p>
                Cuéntame qué te gustaría aprender. Encontraremos cursos
                <br className="desktop-break" /> que se ajusten a tu nivel, tu
                tiempo y tus metas.
              </p>
              <div className="prompt-grid">
                {prompts.map((prompt) => (
                  <button
                    key={prompt.icon}
                    onClick={() => setDraft(prompt.text)}
                  >
                    <span className="prompt-number">
                      {prompt.icon}
                      <ArrowRight size={17} />
                    </span>
                    <strong>{prompt.title}</strong>
                    <span>{prompt.text.split('.')[0]}.</span>
                  </button>
                ))}
              </div>
              <div className="how-it-works">
                <span>
                  <BookOpen size={16} /> Guías de aprendizaje
                </span>
                <span>·</span>
                <span>Búsqueda de cursos</span>
                <span>·</span>
                <span>Recomendaciones para ti</span>
              </div>
            </div>
          ) : (
            <div className="messages" aria-live="polite" aria-busy={busy}>
              {messages.map((message) => (
                <article key={message.id} className={`message ${message.role}`}>
                  <span
                    className={`message-avatar ${message.role === 'assistant' ? 'assistant-avatar' : ''}`}
                  >
                    {message.role === 'assistant' ? (
                      <Compass size={20} />
                    ) : (
                      user.name.charAt(0).toUpperCase()
                    )}
                  </span>
                  <div className="message-body">
                    <div className="message-heading">
                      {message.role === 'assistant' ? 'Rumbo' : 'Tú'}
                      {message.role === 'assistant' && <span>ORIENTADOR</span>}
                    </div>
                    <div className="prose-message">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: (props) => (
                            <a
                              {...props}
                              target="_blank"
                              rel="noopener noreferrer"
                            />
                          )
                        }}
                      >
                        {message.content}
                      </ReactMarkdown>
                    </div>
                    {message.tools && message.tools.length > 0 && (
                      <details className="tool-details">
                        <summary>
                          {message.tools.length} consultas a herramientas
                        </summary>
                        <ul>
                          {message.tools.map((tool, index) => (
                            <li key={`${tool}-${index}`}>{tool}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {message.role === 'assistant' && (
                      <span
                        className={`message-status ${message.status === 'Error' ? 'failed' : ''}`}
                      >
                        {busy &&
                          message.id === messages[messages.length - 1]?.id && (
                            <Loader2 size={12} className="spin" />
                          )}
                        {message.status || 'Guardada'}
                      </span>
                    )}
                  </div>
                </article>
              ))}
              <div ref={end} />
            </div>
          )}
        </div>
        <div className="composer-area">
          <form className="composer" onSubmit={send}>
            <label className="sr-only" htmlFor="question">
              Tu mensaje para el orientador
            </label>
            <textarea
              id="question"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Quiero aprender…"
              rows={2}
              maxLength={12000}
              disabled={loading || busy}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  send()
                }
              }}
            />
            <div className="composer-bottom">
              <span>
                <Sparkles size={14} /> Tu curiosidad marca el camino
              </span>
              {busy ? (
                <button
                  type="button"
                  className="send-button stop-button"
                  onClick={() => {
                    cancelled.current = true
                    controller.current?.abort()
                  }}
                >
                  <Square size={13} fill="currentColor" /> Detener
                </button>
              ) : (
                <button
                  type="submit"
                  className="send-button"
                  disabled={!draft.trim() || !agentId || loading}
                >
                  <span>Enviar</span>
                  <Send size={15} />
                </button>
              )}
            </div>
          </form>
          <p className="composer-note">
            La IA puede equivocarse. Verifica precios, requisitos y
            disponibilidad en las fuentes.
          </p>
        </div>
      </section>
      {showDocs && (
        <Documentos onClose={() => setShowDocs(false)} onError={handleError} />
      )}
      {showEvents && (
        <aside className="events-panel">
          <div className="events-heading">
            <div>
              <Activity size={18} />
              <strong>El agente, en vivo</strong>
            </div>
            <button
              className="icon-button"
              aria-label="Cerrar eventos"
              onClick={() => setShowEvents(false)}
            >
              <X size={17} />
            </button>
          </div>
          <p>
            Eventos SSE de la última respuesta de esta vista. Se muestran hasta
            200 eventos.
          </p>
          {events.length === 0 ? (
            <div className="events-empty">
              <Activity size={27} />
              <p>Envía un mensaje para ver cómo trabaja el agente.</p>
            </div>
          ) : (
            <ol className="event-list">
              {events.map((event) => (
                <li key={event.id}>
                  <span
                    className={`event-marker ${event.name === 'RunError' ? 'error' : ''}`}
                  />
                  <div>
                    <strong>{event.name}</strong>
                    <time>{event.time}</time>
                    {event.detail && <p>{event.detail}</p>}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <div className="events-key">
            <strong>Cómo leerlo</strong>
            <p>
              RunStarted: comienza.
              <br />
              RunContent: llega texto.
              <br />
              ToolCallStarted: consulta una herramienta.
              <br />
              RunCompleted: termina.
              <br />
              RunError: ocurrió un fallo.
            </p>
          </div>
        </aside>
      )}
      {(rename || deleteSession) && (
        <div className="modal-backdrop">
          <section
            className="session-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
          >
            <h2 id="dialog-title">
              {rename
                ? 'Renombrar conversación'
                : '¿Eliminar esta conversación?'}
            </h2>
            {rename ? (
              <form onSubmit={mutateSession}>
                <label>
                  Nombre
                  <input
                    autoFocus
                    value={sessionName}
                    onChange={(event) => setSessionName(event.target.value)}
                    maxLength={100}
                    required
                  />
                </label>
                <div className="modal-actions">
                  <button
                    type="button"
                    disabled={mutation}
                    onClick={() => setRename(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    className="primary-button"
                    disabled={mutation || !sessionName.trim()}
                  >
                    Guardar
                  </button>
                </div>
              </form>
            ) : (
              <>
                <p>
                  Se eliminará «
                  {deleteSession?.session_name || 'Nueva conversación'}» y su
                  historial. Esta acción no se puede deshacer.
                </p>
                <div className="modal-actions">
                  <button
                    disabled={mutation}
                    onClick={() => setDeleteSession(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    className="danger-button"
                    disabled={mutation}
                    onClick={() => mutateSession()}
                  >
                    Eliminar conversación
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  )
}
