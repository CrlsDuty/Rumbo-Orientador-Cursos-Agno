"""Pruebas sin red, sin clave Gemini y sin modificar las bases reales."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from agno.agent import Agent
from agno.db.sqlite import SqliteDb
from agno.models.google import Gemini
from agno.models.response import ModelResponse
from agno.os import AgentOS
from fastapi.testclient import TestClient

from autenticacion import COOKIE, crear_autenticacion, proteger


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.db = SqliteDb(db_file=str(self.root / "sesiones.db"))
        agente = Agent(id="orientador-cursos", model=Gemini(id="modelo-no-utilizado"), db=self.db)
        base, self.cuentas = crear_autenticacion(self.root)
        self.os = AgentOS(agents=[agente], db=self.db, base_app=base, telemetry=False)
        self.app = self.os.get_app()
        proteger(self.app, self.cuentas)
        self.a = TestClient(self.app)
        self.a.__enter__()
        self.b = TestClient(self.app)
        self.password = "Contraseña-prueba-123"

    def tearDown(self):
        self.b.close()
        self.a.__exit__(None, None, None)
        self.db.db_engine.dispose()
        self.temp.cleanup()

    def registrar(self, cliente, email):
        result = cliente.post('/auth/register', json={"name": "Estudiante", "email": email, "password": self.password})
        self.assertEqual(result.status_code, 201, result.text)
        return result.json()

    def sesion(self):
        response = self.a.post('/sessions', json={"agent_id": "orientador-cursos", "session_name": "Python", "user_id": "identidad-falsa"})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_requires_login(self):
        for path in ['/agents', '/sessions', '/auth/me', '/knowledge/content']:
            self.assertEqual(self.a.get(path).status_code, 401)
        self.assertEqual(self.a.get('/openapi.json').status_code, 200)

    def test_auth_password_and_revocation(self):
        user = self.registrar(self.a, 'estudiante@example.com')
        token = self.a.cookies.get(COOKIE)
        self.assertEqual(self.a.get('/auth/me').json()['id'], user['id'])
        with self.cuentas.conectar() as db:
            stored = db.execute('SELECT password_hash FROM usuarios').fetchone()[0]
            self.assertNotIn(self.password, stored)
        self.assertEqual(self.a.post('/auth/logout').status_code, 204)
        self.a.cookies.set(COOKIE, token)
        self.assertEqual(self.a.get('/sessions').status_code, 401)
        self.a.cookies.clear()
        self.assertEqual(self.a.post('/auth/login', json={"email": user['email'], "password": 'incorrecta-123'}).status_code, 401)
        self.assertEqual(self.a.post('/auth/login', json={"email": user['email'], "password": self.password}).status_code, 200)

    def test_sessions_are_isolated_and_spoofing_is_rejected(self):
        user = self.registrar(self.a, 'alice@example.com')
        self.registrar(self.b, 'bob@example.com')
        session = self.sesion()
        sid = session['session_id']
        self.assertEqual(session['user_id'], user['id'])
        self.assertEqual(len(self.a.get('/sessions?type=agent').json()['data']), 1)
        self.assertEqual(self.b.get(f'/sessions?type=agent&user_id={user["id"]}').json()['data'], [])
        for suffix in ['', '/runs']:
            self.assertEqual(self.b.get(f'/sessions/{sid}{suffix}?type=agent').status_code, 404)
        self.assertEqual(self.b.patch(f'/sessions/{sid}?type=agent', json={"session_name": "Otro"}).status_code, 404)
        # Agno implementa DELETE idempotente: 204 aunque no exista para ese usuario.
        self.assertIn(self.b.delete(f'/sessions/{sid}?type=agent').status_code, [204, 404])
        self.assertEqual(self.a.get(f'/sessions/{sid}?type=agent').status_code, 200)
        self.assertEqual(self.b.post('/sessions', json={"session_id": sid, "agent_id": "orientador-cursos"}).status_code, 409)
        # Debe fallar ANTES de contactar al proveedor de IA.
        run = self.b.post('/agents/orientador-cursos/runs', data={"message": "Hola", "session_id": sid, "user_id": user['id']})
        self.assertIn(run.status_code, [403, 404], run.text)
        self.assertEqual(self.a.patch(f'/sessions/{sid}?type=agent', json={"session_name": "Mi ruta"}).status_code, 200)
        self.assertEqual(self.a.get(f'/sessions/{sid}?type=agent').json()['session_name'], 'Mi ruta')
        self.assertEqual(self.a.get(f'/sessions/{sid}/runs?type=agent').json(), [])
        self.assertIn(self.a.delete(f'/sessions/{sid}?type=agent').status_code, [200, 204])
        self.assertEqual(self.a.get('/sessions?type=agent').json()['data'], [])

    def test_cookie_flags_and_origin_protection(self):
        result = self.a.post('/auth/register', json={"name": "Estudiante", "email": "a@example.com", "password": self.password})
        cookie = result.headers['set-cookie'].lower()
        self.assertIn('httponly', cookie)
        self.assertIn('samesite=strict', cookie)
        self.assertEqual(self.a.post('/auth/logout', headers={"Origin": "https://otro-sitio.example"}).status_code, 403)
        self.assertEqual(self.a.get('/auth/me').status_code, 200)

    def test_no_administrative_permissions(self):
        self.registrar(self.a, 'a@example.com')
        self.assertEqual(self.a.get('/agents').status_code, 200)
        self.assertEqual(self.a.post('/databases/all/migrate').status_code, 403)

    def test_expired_and_tampered_cookie(self):
        self.registrar(self.a, 'a@example.com')
        token = self.a.cookies.get(COOKIE)
        self.a.cookies.clear()
        self.a.cookies.set(COOKIE, token[:-10] + 'invalidkey')
        self.assertEqual(self.a.get('/auth/me').status_code, 401)
        self.a.cookies.clear()
        self.a.cookies.set(COOKIE, token)
        with self.cuentas.conectar() as db:
            db.execute('UPDATE accesos SET expira=0')
        self.assertEqual(self.a.get('/sessions').status_code, 401)

    def test_login_limit(self):
        for _ in range(8):
            result = self.a.post('/auth/login', json={"email": "no@example.com", "password": self.password})
            self.assertEqual(result.status_code, 401)
        self.assertEqual(self.a.post('/auth/login', json={"email": "no@example.com", "password": self.password}).status_code, 429)

    def test_stream_and_history_survive_new_login(self):
        self.registrar(self.a, 'stream@example.com')
        session = self.sesion()
        sid = session['session_id']

        async def provider_stream(*args, **kwargs):
            yield ModelResponse(content='Hola, ')
            yield ModelResponse(content='estudiante.')

        # Se simula solamente el proveedor. Agno ejecuta sus rutas, eventos y persistencia reales.
        with patch.object(Gemini, 'ainvoke_stream', provider_stream):
            response = self.a.post('/agents/orientador-cursos/runs', data={"message": "Hola", "session_id": sid, "stream": "true"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn('text/event-stream', response.headers['content-type'])
        self.assertIn('event: RunStarted', response.text)
        self.assertIn('event: RunContent', response.text)
        self.assertIn('event: RunCompleted', response.text)
        self.assertNotIn('event: RunError', response.text)
        self.a.post('/auth/logout')
        self.a.post('/auth/login', json={"email": "stream@example.com", "password": self.password})
        runs = self.a.get(f'/sessions/{sid}/runs?type=agent').json()
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]['run_input'], 'Hola')
        self.assertEqual(runs[0]['content'], 'Hola, estudiante.')


if __name__ == '__main__':
    unittest.main()
