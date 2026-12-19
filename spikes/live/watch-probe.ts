// L2: 200 atomic writes (temp file in the same directory, then rename over the target), 100 ms apart, each
// with different content, while a watcher on the directory reads the file on every event and records its
// SHA-256. Run: bun watch-probe.ts [directory]. Without an argument it uses a fresh directory of the OS temp dir.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const total = 200
const sha = (bytes: string) => createHash('sha256').update(bytes).digest('hex')
const dir = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'basalt-watch-'))
const target = join(dir, 'drawing.json')
writeFileSync(target, 'initial')

const seen = new Set<string>()
let events = 0
const watcher = watch(dir, (_event, name) => {
  if (name !== 'drawing.json') return
  events += 1
  try {
    seen.add(sha(readFileSync(target, 'utf8')))
  } catch {
    // renamed away between the event and the read: not a recorded hash
  }
})

// The watcher arms asynchronously: the first run without this pause missed write 0 only (199 of 200).
await new Promise((resolve) => setTimeout(resolve, 500))

const written: string[] = []
for (let i = 0; i < total; i += 1) {
  const bytes = JSON.stringify({ write: i, payload: crypto.randomUUID() })
  const temp = join(dir, `drawing.json.${i}.tmp`)
  writeFileSync(temp, bytes)
  renameSync(temp, target)
  written.push(sha(bytes))
  await new Promise((resolve) => setTimeout(resolve, 100))
}
await new Promise((resolve) => setTimeout(resolve, 1000))
watcher.close()

const missed = written.flatMap((hash, index) => (seen.has(hash) ? [] : [index]))
rmSync(dir, { recursive: true, force: true })
const result = {
  os: `${process.platform}/${process.arch}`,
  bun: Bun.version,
  writes: total,
  hashesRecorded: written.length - missed.length,
  events,
  missed,
  pass: missed.length === 0,
}
// oxlint-disable-next-line no-console
console.log(JSON.stringify(result))
process.exitCode = result.pass ? 0 : 1
