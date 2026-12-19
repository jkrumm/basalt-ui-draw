// The spike's server: one drawing file in a temp directory, atomic rename writes, a revision per content,
// server-sent events fed by fs.watch on the directory, and the agent's read-modify-write.
// Run alone: bun server.ts. human.ts starts it itself and stops it at the end.
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'

const here = import.meta.dir
const revisionOf = (bytes: string) => createHash('sha256').update(bytes).digest('hex')

export type Writer = 'human' | 'agent'

export const startServer = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basalt-live-'))
  const target = join(dir, 'drawing.json')
  const initial = JSON.stringify({ type: 'excalidraw', version: 2, elements: [] })
  writeFileSync(target, initial)

  await build({
    root: here,
    logLevel: 'error',
    define: { 'process.env.IS_PREACT': JSON.stringify('false') },
    oxc: { jsx: { runtime: 'automatic' } },
    build: { outDir: join(here, 'dist'), emptyOutDir: true },
  })

  let sequence = 0
  const atomicWrite = (bytes: string) => {
    const temp = join(dir, `drawing.json.${process.pid}.${sequence++}.tmp`)
    writeFileSync(temp, bytes)
    renameSync(temp, target)
  }

  // One mutex for every writer, so a read-modify-write and a PUT's revision check never interleave.
  let tail: Promise<unknown> = Promise.resolve()
  const locked = <T>(job: () => T | Promise<T>): Promise<T> => {
    const run = tail.then(job)
    tail = run.catch(() => undefined)
    return run
  }

  const writes = { human: 0, agent: 0, conflicts: 0 }
  const subscribers = new Set<(chunk: string) => void>()
  let announced = revisionOf(initial)
  const announce = () => {
    let bytes: string
    try {
      bytes = readFileSync(target, 'utf8')
    } catch {
      return
    }
    const rev = revisionOf(bytes)
    if (rev === announced) return
    announced = rev
    for (const send of subscribers) send(`event: changed\ndata: ${rev}\n\n`)
  }
  // The directory, not the file: an atomic rename replaces the inode.
  const watcher = watch(dir, (_event, name) => {
    if (name === 'drawing.json') announce()
  })

  const read = () => {
    const bytes = readFileSync(target, 'utf8')
    return { bytes, rev: revisionOf(bytes) }
  }
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    })

  type Doc = { elements: Record<string, unknown>[] }
  type AgentOp =
    | { op: 'add'; element: Record<string, unknown> }
    | { op: 'move'; id: string; dx: number }

  const encoder = new TextEncoder()
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch: async (request) => {
      const url = new URL(request.url)
      if (url.pathname === '/file' && request.method === 'GET') {
        const { bytes, rev } = read()
        return new Response(bytes, {
          headers: { 'content-type': 'application/json', 'x-rev': rev },
        })
      }
      if (url.pathname === '/file' && request.method === 'PUT') {
        const base = url.searchParams.get('base')
        const body = await request.text()
        return locked(() => {
          const current = read()
          if (current.rev !== base) {
            writes.conflicts += 1
            return json({ rev: current.rev, doc: JSON.parse(current.bytes) }, 409)
          }
          const doc = JSON.parse(body) as Doc
          const bytes = JSON.stringify({ type: 'excalidraw', version: 2, elements: doc.elements })
          atomicWrite(bytes)
          writes.human += 1
          return json({ rev: revisionOf(bytes) })
        })
      }
      if (url.pathname === '/agent' && request.method === 'POST') {
        const operation = (await request.json()) as AgentOp
        return locked(() => {
          const doc = JSON.parse(read().bytes) as Doc
          let touched: Record<string, unknown> | undefined
          if (operation.op === 'add') {
            touched = operation.element
            doc.elements.push(touched)
          } else {
            touched = doc.elements.find((element) => element.id === operation.id)
            if (touched === undefined) return json({ error: 'no such element' }, 404)
            touched.x = (touched.x as number) + operation.dx
            touched.version = (touched.version as number) + 1
            touched.versionNonce = randomBytes(4).readInt32BE()
            touched.updated = Date.now()
          }
          const bytes = JSON.stringify(doc)
          atomicWrite(bytes)
          writes.agent += 1
          return json({ rev: revisionOf(bytes), element: touched })
        })
      }
      if (url.pathname === '/stats') return json({ ...writes, subscribers: subscribers.size })
      if (url.pathname === '/events') {
        let send: ((chunk: string) => void) | undefined
        let ping: ReturnType<typeof setInterval> | undefined
        const stream = new ReadableStream({
          start(controller) {
            send = (chunk) => controller.enqueue(encoder.encode(chunk))
            subscribers.add(send)
            send(': open\n\n')
            ping = setInterval(() => send?.(': ping\n\n'), 5000)
          },
          cancel() {
            if (send) subscribers.delete(send)
            clearInterval(ping)
          },
        })
        return new Response(stream, {
          headers: {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
          },
        })
      }
      const file = Bun.file(join(here, 'dist', url.pathname === '/' ? 'index.html' : url.pathname))
      return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 })
    },
  })

  return {
    url: `http://localhost:${server.port}`,
    dir,
    target,
    stats: () => ({ ...writes, subscribers: subscribers.size }),
    stop: () => {
      watcher.close()
      void server.stop(true)
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

if (import.meta.main) {
  const running = await startServer()
  // oxlint-disable-next-line no-console
  console.log(running.url)
}
