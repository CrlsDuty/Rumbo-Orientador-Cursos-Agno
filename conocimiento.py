"""Base vectorial persistente; Gemini convierte textos en vectores para buscarlos.

Chunking de los documentos que suben los usuarios (POST /knowledge/content):
- ChunkingPorFrases: fragmentos de hasta 1000 caracteres que terminan en un fin de frase
  (o, si no hay, en un espacio) y 150 caracteres de solapamiento que empiezan en una
  palabra completa. No se pierde texto entre fragmentos.
- PDF: se lee página por página (PDFReader) y cada página se fragmenta igual.
El chunking se fija aquí, en el servidor, para que el navegador no pueda cambiarlo.
"""
from pathlib import Path

from configuracion import DATOS, EMBEDDING
from agno.db.sqlite import SqliteDb
from agno.knowledge.chunking.strategy import ChunkingStrategy
from agno.knowledge.content import ContentStatus
from agno.knowledge.document.base import Document
from agno.knowledge.embedder.google import GeminiEmbedder
from agno.knowledge.knowledge import Knowledge
from agno.knowledge.reader.pdf_reader import PDFReader
from agno.knowledge.reader.text_reader import TextReader
from agno.vectordb.chroma import ChromaDb
from agno.vectordb.search import SearchType

TAMANO_CHUNK = 1000
SOLAPAMIENTO = 150
EXTENSIONES = {".pdf", ".md", ".markdown", ".txt"}
MAX_BYTES = 10 * 1024 * 1024


class ChunkingPorFrases(ChunkingStrategy):
    """Fragmentos de tamaño acotado que respetan frases y palabras, con solapamiento."""

    def __init__(self, chunk_size: int = TAMANO_CHUNK, overlap: int = SOLAPAMIENTO):
        if not 0 <= overlap < chunk_size:
            raise ValueError("El solapamiento debe ser menor que el tamaño del fragmento.")
        self.chunk_size, self.overlap = chunk_size, overlap

    def cortes(self, texto: str):
        """Devuelve los pares (inicio, fin) de cada fragmento."""
        inicio, largo = 0, len(texto)
        while inicio < largo:
            fin = min(inicio + self.chunk_size, largo)
            if fin < largo:
                ventana = texto[inicio:fin]
                frase = max(ventana.rfind(". "), ventana.rfind("? "), ventana.rfind("! "),
                            ventana.rfind("\n"))
                if frase >= self.chunk_size * 0.6:   # cerrar en fin de frase si no deja un trozo corto
                    fin = inicio + frase + 1
                elif (espacio := ventana.rfind(" ")) > 0:
                    fin = inicio + espacio
            yield inicio, fin
            if fin >= largo:
                break
            siguiente = max(fin - self.overlap, inicio + 1)
            espacio = texto.find(" ", siguiente, fin)
            inicio = espacio + 1 if espacio != -1 else siguiente  # empezar en una palabra completa

    def chunk(self, document: Document):
        texto = self.clean_text(document.content).strip()
        fragmentos = []
        for numero, (inicio, fin) in enumerate(self.cortes(texto), 1):
            contenido = texto[inicio:fin].strip()
            if not contenido:
                continue
            meta = {**document.meta_data, "chunk": numero, "chunk_size": len(contenido)}
            fragmentos.append(Document(id=self._generate_chunk_id(document, numero, contenido),
                                       name=document.name, meta_data=meta, content=contenido))
        return fragmentos


def estrategia():
    return ChunkingPorFrases(TAMANO_CHUNK, SOLAPAMIENTO)


class ConocimientoOrientador(Knowledge):
    """Knowledge de Agno con lectores y chunking definidos por el proyecto."""

    async def _aload_content(self, content, upsert, skip_if_exists, include=None, exclude=None):
        # Documentos de un usuario: solo archivos propios, nunca URLs ni rutas del servidor.
        if content.user_id is not None:
            archivo = getattr(content.file_data, "filename", None) or content.name or ""
            motivo = None
            if content.url or content.path or content.topics or content.remote_content or not content.file_data:
                motivo = "Solo se admiten archivos subidos desde la interfaz."
            elif not extension_admitida(archivo):
                motivo = "Formato no admitido. Usa PDF, Markdown (.md) o texto (.txt)."
            elif content.size and content.size > MAX_BYTES:
                motivo = "El archivo supera 10 MB."
            if motivo:
                content.status, content.status_message = ContentStatus.FAILED, motivo
                await self._ainsert_contents_db(content)
                return
        await super()._aload_content(content, upsert, skip_if_exists, include, exclude)

    def _select_reader(self, extension):
        """Agno lo usa para los archivos subidos; recibe la extensión (o el MIME si no hay)."""
        clave = (extension or "").lower()
        if clave in {".pdf", "application/pdf"}:
            return PDFReader(chunking_strategy=estrategia(), split_on_pages=True)
        if clave in EXTENSIONES or clave in {"text/plain", "text/markdown"}:
            return TextReader(chunking_strategy=estrategia())
        # Texto cargado por cargar_conocimiento.py (guías): lector por defecto de Agno.
        # Los formatos no admitidos de los usuarios ya se rechazan en _aload_content.
        return super()._select_reader(extension)


def extension_admitida(nombre: str) -> bool:
    return Path(nombre or "").suffix.lower() in EXTENSIONES


def crear_conocimiento(carpeta: Path = DATOS, embedder=None):
    return ConocimientoOrientador(
        name="Rutas y criterios del orientador",
        content_db=SqliteDb(db_file=str(carpeta / "conocimientos.db")),
        vector_db=ChromaDb(
            collection="orientador_cursos",
            path=str(carpeta / "chroma"),
            persistent_client=True,
            search_type=SearchType.vector,
            embedder=embedder or GeminiEmbedder(id=EMBEDDING),
        ),
    )
