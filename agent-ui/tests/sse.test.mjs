import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(
  new URL('../src/lib/orientador-api.ts', import.meta.url),
  'utf8'
)
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022
  }
}).outputText
const { createSSEParser, readEvents } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
)

test('frames divididos en cada posición, CRLF, comentarios y JSON con llaves', () => {
  const wire =
    ': keepalive\r\n\r\nevent: RunContent\r\ndata: {"content":"Hola {Python}"}\r\n\r\nevent: RunCompleted\ndata: {"event":"RunCompleted"}\n\n'
  for (let index = 0; index <= wire.length; index++) {
    const events = []
    const parser = createSSEParser((event) => events.push(event))
    parser.push(wire.slice(0, index))
    parser.push(wire.slice(index))
    parser.finish()
    assert.deepEqual(events, [
      { content: 'Hola {Python}', event: 'RunContent' },
      { event: 'RunCompleted' }
    ])
  }
})

test('UTF-8 partido byte a byte conserva tildes y emojis', async () => {
  const bytes = new TextEncoder().encode(
    'event: RunContent\ndata: {"content":"Orientación 🧭"}\n\n'
  )
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
      controller.close()
    }
  })
  const events = []
  await readEvents(new Response(stream), (event) => events.push(event))
  assert.equal(events[0].content, 'Orientación 🧭')
})

test('admite envolturas event/data y datos multilínea', () => {
  const events = []
  const parser = createSSEParser((event) => events.push(event))
  parser.push('data: {"event":"RunContent","data":{"content":"A"}}\n\n')
  parser.push('event: RunError\ndata: {\ndata: "content":"Sin cuota"}\n\n')
  parser.push('data: [DONE]\n\n')
  parser.finish()
  assert.equal(events[0].content, 'A')
  assert.equal(events[1].event, 'RunError')
  assert.equal(events[1].content, 'Sin cuota')
})

test('no acepta como completo un evento truncado o JSON inválido', () => {
  const parser = createSSEParser(() => {})
  parser.push('event: RunContent\ndata: {"content":"incompleto')
  assert.throws(() => parser.finish(), /incompleto/)
  assert.throws(
    () => createSSEParser(() => {}).push('data: {invalido}\n\n'),
    SyntaxError
  )
})
