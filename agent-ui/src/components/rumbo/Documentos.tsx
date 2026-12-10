'use client'

import {
  ChangeEvent,
  FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FileText,
  Library,
  Loader2,
  Search,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import { body, json, request } from '@/lib/orientador-api'

type Documento = {
  id: string
  name?: string
  size?: string
  status?: 'processing' | 'completed' | 'failed' | string
  status_message?: string
  updated_at?: string
  metadata?: Record<string, unknown>
}
type Resultado = {
  id?: string
  content: string
  name?: string
  meta_data?: Record<string, unknown>
}

export const EXTENSIONES = ['.pdf', '.md', '.markdown', '.txt']
export const MAX_BYTES = 10 * 1024 * 1024

export function validarArchivo(nombre: string, bytes: number): string {
  const punto = nombre.lastIndexOf('.')
  const extension = punto >= 0 ? nombre.slice(punto).toLowerCase() : ''
  if (!EXTENSIONES.includes(extension))
    return 'Formato no admitido. Usa PDF, Markdown (.md) o texto (.txt).'
  if (bytes > MAX_BYTES) return 'El archivo supera 10 MB.'
  if (bytes === 0) return 'El archivo está vacío.'
  return ''
}

function tamano(valor?: string) {
  const bytes = Number(valor)
  if (!bytes) return ''
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

// Las guías se cargan sin dueño (compartidas): el servidor no deja borrarlas.
export const esGuia = (doc: Documento) => doc.metadata?.tipo === 'guia_interna'

const ESTADOS: Record<string, string> = {
  processing: 'Procesando…',
  completed: 'Listo para el orientador',
  failed: 'No se pudo procesar'
}

export default function Documentos({
  onClose,
  onError
}: {
  onClose: () => void
  onError: (cause: unknown) => void
}) {
  const [documentos, setDocumentos] = useState<Documento[]>([])
  const [cargando, setCargando] = useState(true)
  const [subiendo, setSubiendo] = useState(false)
  const [aviso, setAviso] = useState('')
  const [borrar, setBorrar] = useState<Documento | null>(null)
  const [consulta, setConsulta] = useState('')
  const [buscando, setBuscando] = useState(false)
  const [resultados, setResultados] = useState<Resultado[] | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const cargar = useCallback(async () => {
    const result = await json<{ data: Documento[] }>(
      '/knowledge/content?limit=50&sort_by=updated_at&sort_order=desc'
    )
    setDocumentos(result.data)
  }, [])

  useEffect(() => {
    cargar()
      .catch(onError)
      .finally(() => setCargando(false))
  }, [cargar, onError])

  // Mientras haya documentos en proceso, consulta su estado cada 2 segundos.
  const propios = documentos.filter((doc) => !esGuia(doc))
  const guias = documentos.filter(esGuia)
  const pendientes = documentos.some((doc) => doc.status === 'processing')
  useEffect(() => {
    if (!pendientes) return
    const timer = window.setInterval(() => cargar().catch(onError), 2000)
    return () => window.clearInterval(timer)
  }, [pendientes, cargar, onError])

  async function subir(event: ChangeEvent<HTMLInputElement>) {
    const archivo = event.target.files?.[0]
    event.target.value = ''
    if (!archivo) return
    const problema = validarArchivo(archivo.name, archivo.size)
    setAviso(problema)
    if (problema) return
    setSubiendo(true)
    try {
      const form = new FormData()
      form.append('file', archivo)
      form.append('name', archivo.name)
      form.append(
        'metadata',
        JSON.stringify({ archivo: archivo.name, tipo: 'documento_usuario' })
      )
      const creado = await json<Documento>('/knowledge/content', {
        method: 'POST',
        body: form
      })
      setDocumentos((actual) => [
        { ...creado, name: archivo.name, status: 'processing' },
        ...actual.filter((doc) => doc.id !== creado.id)
      ])
    } catch (cause) {
      onError(cause)
    } finally {
      setSubiendo(false)
    }
  }

  async function eliminar() {
    if (!borrar) return
    try {
      await request(`/knowledge/content/${encodeURIComponent(borrar.id)}`, {
        method: 'DELETE'
      })
      setDocumentos((actual) => actual.filter((doc) => doc.id !== borrar.id))
      setResultados(null)
    } catch (cause) {
      onError(cause)
    } finally {
      setBorrar(null)
    }
  }

  async function buscar(event: FormEvent) {
    event.preventDefault()
    if (!consulta.trim()) return
    setBuscando(true)
    try {
      const result = await json<{ data: Resultado[] }>('/knowledge/search', {
        method: 'POST',
        ...body({ query: consulta.trim(), max_results: 3 })
      })
      setResultados(result.data)
    } catch (cause) {
      onError(cause)
    } finally {
      setBuscando(false)
    }
  }

  return (
    <aside className="events-panel docs-panel" aria-label="Documentos">
      <div className="events-heading">
        <div>
          <Library size={18} />
          <strong>Tus documentos</strong>
        </div>
        <button
          className="icon-button"
          aria-label="Cerrar documentos"
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </div>
      <p>
        Sube apuntes o programas de curso. Se dividen en fragmentos de 1000
        caracteres y el orientador los consulta junto con sus guías. Solo tú los
        ves.
      </p>
      <input
        ref={input}
        type="file"
        accept={EXTENSIONES.join(',')}
        hidden
        onChange={subir}
        data-testid="subir-documento"
      />
      <button
        className="docs-upload"
        onClick={() => input.current?.click()}
        disabled={subiendo}
      >
        {subiendo ? (
          <Loader2 size={15} className="spin" />
        ) : (
          <Upload size={15} />
        )}
        {subiendo ? 'Subiendo…' : 'Subir documento'}
        <span>PDF, MD o TXT · máx. 10 MB</span>
      </button>
      {aviso && (
        <div className="docs-alert" role="alert">
          <AlertCircle size={14} /> {aviso}
        </div>
      )}
      <ul className="docs-list">
        {cargando && (
          <li className="docs-empty">
            <Loader2 size={16} className="spin" /> Cargando…
          </li>
        )}
        {!cargando && propios.length === 0 && (
          <li className="docs-empty">Aún no has subido documentos.</li>
        )}
        {propios.map((doc) => (
          <li key={doc.id} className={`doc-item ${doc.status || ''}`}>
            <FileText size={16} />
            <div>
              <strong title={doc.name}>{doc.name || 'Documento'}</strong>
              <span className="doc-status">
                {doc.status === 'processing' && (
                  <Loader2 size={11} className="spin" />
                )}
                {doc.status === 'completed' && <CheckCircle2 size={11} />}
                {doc.status === 'failed' && <AlertCircle size={11} />}
                {ESTADOS[doc.status || ''] || doc.status}
                {tamano(doc.size) && ` · ${tamano(doc.size)}`}
              </span>
              {doc.status === 'failed' && doc.status_message && (
                <span className="doc-error">{doc.status_message}</span>
              )}
            </div>
            <button
              className="icon-button"
              title="Eliminar documento"
              aria-label={`Eliminar ${doc.name || 'documento'}`}
              onClick={() => setBorrar(doc)}
            >
              <Trash2 size={13} />
            </button>
          </li>
        ))}
        {guias.length > 0 && (
          <li className="docs-subtitle">Guías del orientador · compartidas</li>
        )}
        {guias.map((doc) => (
          <li key={doc.id} className="doc-item shared">
            <BookOpen size={16} />
            <div>
              <strong title={doc.name}>{doc.name}</strong>
              <span className="doc-status">Solo lectura · para todos</span>
            </div>
          </li>
        ))}
      </ul>
      <form className="docs-search" onSubmit={buscar}>
        <strong>Probar la búsqueda</strong>
        <span>Muestra los fragmentos que recuperaría el orientador.</span>
        <div>
          <input
            value={consulta}
            onChange={(event) => setConsulta(event.target.value)}
            placeholder="¿Qué quieres encontrar?"
            maxLength={500}
          />
          <button
            className="icon-button"
            aria-label="Buscar"
            disabled={buscando || !consulta.trim()}
          >
            {buscando ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Search size={15} />
            )}
          </button>
        </div>
        {resultados && (
          <ol className="docs-results">
            {resultados.length === 0 && <li>Sin resultados.</li>}
            {resultados.map((r, index) => (
              <li key={`${r.id}-${index}`}>
                <b>
                  {index + 1}.{' '}
                  {String(r.meta_data?.archivo || r.name || 'Fragmento')}
                  {r.meta_data?.chunk !== undefined &&
                    ` · fragmento ${String(r.meta_data.chunk)}`}
                  {r.meta_data?.page !== undefined &&
                    ` · pág. ${String(r.meta_data.page)}`}
                </b>
                <span>
                  {r.content.slice(0, 220)}
                  {r.content.length > 220 ? '…' : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
      </form>
      {borrar && (
        <div className="modal-backdrop">
          <section
            className="session-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="doc-dialog"
          >
            <h2 id="doc-dialog">¿Eliminar este documento?</h2>
            <p>
              Se eliminará «{borrar.name || 'Documento'}» y sus fragmentos de la
              base vectorial. El orientador dejará de consultarlo.
            </p>
            <div className="modal-actions">
              <button onClick={() => setBorrar(null)}>Cancelar</button>
              <button className="danger-button" onClick={eliminar}>
                Eliminar
              </button>
            </div>
          </section>
        </div>
      )}
    </aside>
  )
}
