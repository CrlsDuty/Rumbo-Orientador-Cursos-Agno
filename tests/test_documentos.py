"""Subida de documentos por la API de AgentOS: chunking, aislamiento y validaciones (sin red)."""
import hashlib
import tempfile
import time
import unittest
from dataclasses import dataclass
from pathlib import Path

from agno.agent import Agent
from agno.db.sqlite import SqliteDb
from agno.knowledge.embedder.base import Embedder
from agno.models.google import Gemini
from agno.os import AgentOS
from fastapi.testclient import TestClient

from autenticacion import crear_autenticacion, proteger
from agno.knowledge.document.base import Document
from conocimiento import SOLAPAMIENTO, TAMANO_CHUNK, ChunkingPorFrases, crear_conocimiento


@dataclass
class EmbedderFalso(Embedder):
    """Vector determinista por palabras: suficiente para probar la búsqueda sin Gemini."""
    dimensions: int = 64

    def get_embedding(self, text):
        v = [0.0] * self.dimensions
        for palabra in text.lower().split():
            v[int(hashlib.md5(palabra.encode()).hexdigest(), 16) % self.dimensions] += 1.0
        norma = sum(x * x for x in v) ** 0.5 or 1.0
        return [x / norma for x in v]

    def get_embedding_and_usage(self, text):
        return self.get_embedding(text), None

    async def async_get_embedding(self, text):
        return self.get_embedding(text)

    async def async_get_embedding_and_usage(self, text):
        return self.get_embedding(text), None


TEXTO = "\n\n".join(
    f"Sección {i}. El curso de estadística aplicada número {i} explica regresión lineal, "
    f"muestreo y pruebas de hipótesis con ejemplos prácticos en Python y pandas." for i in range(40)
)


class ChunkingTest(unittest.TestCase):
    def test_fragmentos_sin_perdida_y_con_solapamiento(self):
        texto = "\n Título del programa\n" + TEXTO
        partes = ChunkingPorFrases().chunk(Document(name="doc", content=texto))
        self.assertGreater(len(partes), 3)
        self.assertTrue(all(150 <= len(p.content) <= TAMANO_CHUNK for p in partes[:-1]))
        palabras = " ".join(p.content for p in partes).split()
        for palabra in texto.split():          # ninguna palabra se pierde
            self.assertIn(palabra, palabras)
        for previo, actual in zip(partes, partes[1:]):
            inicio = actual.content.split()[0]
            self.assertIn(inicio, previo.content)      # el solapamiento repite contexto
            self.assertIn(" " + inicio, " " + previo.content)  # y empieza en palabra completa
        self.assertEqual([p.meta_data["chunk"] for p in partes], list(range(1, len(partes) + 1)))


class DocumentosTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)  # Chroma bloquea archivos en Windows
        root = Path(self.temp.name)
        self.db = SqliteDb(db_file=str(root / "sesiones.db"))
        self.conocimiento = crear_conocimiento(root, EmbedderFalso())
        agente = Agent(id="orientador-cursos", model=Gemini(id="modelo-no-utilizado"), db=self.db,
                       knowledge=self.conocimiento, search_knowledge=True)
        base, cuentas = crear_autenticacion(root)
        app = AgentOS(agents=[agente], db=self.db, base_app=base, telemetry=False).get_app()
        proteger(app, cuentas)
        self.a, self.b = TestClient(app), TestClient(app)
        for cliente, email in [(self.a, "a@example.com"), (self.b, "b@example.com")]:
            r = cliente.post("/auth/register", json={"name": "Estudiante", "email": email, "password": "Contraseña-123"})
            self.assertEqual(r.status_code, 201, r.text)
        self.usuario_a = self.a.get("/auth/me").json()["id"]

    def tearDown(self):
        self.a.close(); self.b.close()
        self.db.db_engine.dispose()
        self.temp.cleanup()

    def subir(self, cliente, nombre, contenido, tipo="text/plain"):
        r = cliente.post("/knowledge/content", files={"file": (nombre, contenido, tipo)})
        self.assertEqual(r.status_code, 202, r.text)
        return r.json()["id"]

    def estado(self, cliente, content_id):
        for _ in range(50):
            r = cliente.get(f"/knowledge/content/{content_id}/status")
            if r.status_code == 200 and r.json()["status"] in ("completed", "failed"):
                return r.json()
            time.sleep(0.1)
        self.fail("El documento no terminó de procesarse")

    def test_subida_chunking_y_aislamiento(self):
        cid = self.subir(self.a, "estadistica.txt", TEXTO.encode())
        self.assertEqual(self.estado(self.a, cid)["status"], "completed")
        # Listado: A ve su documento; B no ve documentos ajenos.
        self.assertEqual([c["id"] for c in self.a.get("/knowledge/content").json()["data"]], [cid])
        self.assertEqual(self.b.get("/knowledge/content").json()["data"], [])
        self.assertEqual(self.b.get(f"/knowledge/content/{cid}").status_code, 404)
        # Chunking definido en el servidor: fragmentos de hasta 1000 caracteres.
        docs = self.conocimiento.search("regresión lineal muestreo", max_results=50, user_id=self.usuario_a)
        self.assertGreater(len(docs), 1)
        self.assertTrue(all(len(d.content) <= TAMANO_CHUNK + SOLAPAMIENTO for d in docs))
        self.assertEqual(self.conocimiento.search("regresión", user_id="otro-usuario"), [])
        # B no puede borrarlo; A sí.
        self.assertIn(self.b.delete(f"/knowledge/content/{cid}").status_code, [403, 404])
        self.assertEqual(self.a.get(f"/knowledge/content/{cid}").status_code, 200)
        self.assertIn(self.a.delete(f"/knowledge/content/{cid}").status_code, [200, 204])
        self.assertEqual(self.a.get("/knowledge/content").json()["data"], [])

    def test_formato_no_admitido_y_url(self):
        cid = self.subir(self.a, "programa.exe", b"MZ binario", "application/octet-stream")
        estado = self.estado(self.a, cid)
        self.assertEqual(estado["status"], "failed")
        self.assertIn("Formato no admitido", estado["status_message"])
        r = self.a.post("/knowledge/content", data={"url": "http://169.254.169.254/latest"})
        self.assertEqual(self.estado(self.a, r.json()["id"])["status"], "failed")
        self.assertEqual(self.a.post("/knowledge/remote-content", data={"config_id": "x", "path": "/"}).status_code, 403)

    def test_guias_compartidas_son_de_solo_lectura(self):
        self.conocimiento.insert(name="ruta_python", text_content="Ruta interna de Python desde cero.",
                                 metadata={"tipo": "guia_interna"})
        guia = self.a.get("/knowledge/content").json()["data"][0]
        self.assertEqual(guia["metadata"]["tipo"], "guia_interna")
        self.assertEqual(self.a.delete(f"/knowledge/content/{guia['id']}").status_code, 403)
        self.assertEqual(self.b.get(f"/knowledge/content/{guia['id']}").status_code, 200)

    def test_limite_de_tamano(self):
        grande = b"a" * (10 * 1024 * 1024 + 200 * 1024)
        r = self.a.post("/knowledge/content", files={"file": ("grande.txt", grande, "text/plain")})
        self.assertEqual(r.status_code, 413)


if __name__ == "__main__":
    unittest.main()
