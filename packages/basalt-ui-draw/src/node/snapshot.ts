// A snapshot is the bytes a save is about to replace, kept in the state folder as
// `history/<id>/<rev>.excalidraw` with the mtime the file had, so its mtime is when that version was saved.
// `history` merges the snapshots with any other source of earlier versions (git commits, a later row).

import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  utimes,
} from 'node:fs/promises'
import { join } from 'node:path'
import { WorkspaceError, parseDrawing } from '../core/index.js'
import type { DrawingFile, DrawingId, Rev, RevisionEntry } from '../core/index.js'

/** Where earlier versions of a drawing come from. `list` is newest first and cut to `limit`. */
export interface HistorySource {
  list(id: DrawingId, limit: number): Promise<RevisionEntry[]>
  read(id: DrawingId, rev: Rev): Promise<DrawingFile | null>
}

export interface SnapshotStore {
  /** Copies the file at `from` to the snapshot of `rev`, keeping its mtime. */
  write(id: DrawingId, rev: Rev, from: string): Promise<void>
  /** Keeps the newest `limit` snapshots of `id`, and always the one of `keep`. */
  prune(id: DrawingId, limit: number, keep: Rev): Promise<void>
  /** Moves the snapshots of `from` to `to`. */
  move(from: DrawingId, to: DrawingId): Promise<void>
  source: HistorySource
}

const SNAPSHOT_RE = /^([0-9a-f]{64})\.excalidraw$/

function code(error: unknown): unknown {
  return (error as { code?: unknown }).code
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch (error) {
    if (code(error) === 'ENOENT' || code(error) === 'ENOTDIR') return []
    throw error
  }
}

interface Found {
  rev: Rev
  /** When the snapshotted version was saved: the mtime the copy keeps through a move. */
  at: number
  size: number
}

export function createSnapshotStore(stateDir: string): SnapshotStore {
  const dirOf = (id: DrawingId): string => join(stateDir, 'history', id)

  /** Newest saved first. */
  const scan = async (id: DrawingId): Promise<Found[]> => {
    const dir = dirOf(id)
    const found: Found[] = []
    for (const name of await names(dir)) {
      const rev = SNAPSHOT_RE.exec(name)?.[1]
      if (rev === undefined) continue
      try {
        const info = await stat(join(dir, name))
        if (info.isFile()) found.push({ rev, at: info.mtimeMs, size: info.size })
      } catch (error) {
        if (code(error) !== 'ENOENT') throw error
      }
    }
    return found.toSorted((a, b) => b.at - a.at)
  }

  const write = async (id: DrawingId, rev: Rev, from: string): Promise<void> => {
    const dir = dirOf(id)
    await mkdir(dir, { recursive: true })
    const target = join(dir, `${rev}.excalidraw`)
    await copyFile(from, target)
    const info = await stat(from)
    await utimes(target, info.atimeMs / 1000, info.mtimeMs / 1000)
  }

  const prune = async (id: DrawingId, limit: number, keep: Rev): Promise<void> => {
    const found = await scan(id)
    let kept = found.slice(0, limit)
    // The version a save just replaced stays even when its mtime is older than the whole history's.
    if (!kept.some((entry) => entry.rev === keep)) {
      const latest = found.find((entry) => entry.rev === keep)
      if (latest !== undefined) kept = [...kept.slice(0, Math.max(limit - 1, 0)), latest]
    }
    await Promise.all(
      found
        .filter((entry) => !kept.includes(entry))
        .map((entry) => rm(join(dirOf(id), `${entry.rev}.excalidraw`), { force: true })),
    )
  }

  const move = async (from: DrawingId, to: DrawingId): Promise<void> => {
    const source = dirOf(from)
    const files = (await names(source)).filter((name) => SNAPSHOT_RE.test(name))
    if (files.length === 0) return
    const target = dirOf(to)
    await mkdir(target, { recursive: true })
    for (const name of files) await rename(join(source, name), join(target, name))
    // Fails while the directory still holds another drawing's history (a folder named like a drawing).
    await rmdir(source).catch(() => undefined)
  }

  const source: HistorySource = {
    async list(id, limit) {
      return (await scan(id)).slice(0, limit).map((entry) => ({
        rev: entry.rev,
        at: new Date(entry.at).toISOString(),
        size: entry.size,
      }))
    },
    async read(id, rev) {
      if (!SNAPSHOT_RE.test(`${rev}.excalidraw`)) return null
      let text: string
      try {
        text = await readFile(join(dirOf(id), `${rev}.excalidraw`), 'utf8')
      } catch (error) {
        if (code(error) === 'ENOENT') return null
        throw error
      }
      const parsed = parseDrawing(text)
      if (!parsed.ok)
        throw new WorkspaceError('invalid-file', `the snapshot ${rev} of ${id} does not parse`)
      return parsed.doc
    },
  }

  return { write, prune, move, source }
}
