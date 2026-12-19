// The trash: a removed drawing is renamed into `<stateDir>/trash/<now in ms>/<id>`, so the directory name is
// the time it was trashed. `restore` takes the newest copy back; every call first drops the copies older than
// `days`, by the injected clock.

import { copyFile, mkdir, open, readdir, rename, rm, rmdir, stat, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { validateDrawingId } from '../core/index.js'
import type { DrawingId } from '../core/index.js'

const DAY_MS = 86_400_000

function code(error: unknown): unknown {
  return (error as { code?: unknown }).code
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (code(error) === 'ENOENT' || code(error) === 'ENOTDIR') return false
    throw error
  }
}

/** A rename; across file systems a copy, an fsync of the copy and then the delete. */
export async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (error) {
    if (code(error) !== 'EXDEV') throw error
    await copyFile(from, to)
    const handle = await open(to, 'r+')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
    await unlink(from)
  }
}

export interface TrashedFile {
  id: DrawingId
  /** Epoch milliseconds it was trashed. */
  trashedAt: number
  path: string
}

export interface Trash {
  /** Moves the file at `path` into the trash as `id`. */
  put(id: DrawingId, path: string): Promise<void>
  /** Every trashed file, in no set order. */
  list(): Promise<TrashedFile[]>
  /** The newest trashed copy of `id`, or null. */
  newest(id: DrawingId): Promise<TrashedFile | null>
  /** Moves a trashed copy to `to` and removes the folders it leaves empty. */
  take(file: TrashedFile, to: string): Promise<void>
  purge(): Promise<void>
}

export function createTrash(options: { stateDir: string; now: () => number; days: number }): Trash {
  const root = join(options.stateDir, 'trash')

  const stamps = async (): Promise<number[]> => {
    try {
      return (await readdir(root))
        .filter((name) => /^\d+$/.test(name))
        .map(Number)
        .toSorted((a, b) => b - a)
    } catch (error) {
      if (code(error) === 'ENOENT') return []
      throw error
    }
  }

  const purge = async (): Promise<void> => {
    const cutoff = options.now() - options.days * DAY_MS
    for (const stamp of await stamps()) {
      if (stamp < cutoff) await rm(join(root, String(stamp)), { recursive: true, force: true })
    }
  }

  const put = async (id: DrawingId, path: string): Promise<void> => {
    await purge()
    let stamp = options.now()
    // Two copies of one id trashed in the same millisecond keep apart.
    while (await exists(join(root, String(stamp), id))) stamp++
    const target = join(root, String(stamp), id)
    await mkdir(dirname(target), { recursive: true })
    await moveFile(path, target)
  }

  const list = async (): Promise<TrashedFile[]> => {
    await purge()
    const files: TrashedFile[] = []
    for (const stamp of await stamps()) {
      const dir = join(root, String(stamp))
      for (const relative of await readdir(dir, { recursive: true })) {
        const id = relative.split('\\').join('/')
        if (validateDrawingId(id) === null)
          files.push({ id, trashedAt: stamp, path: join(dir, relative) })
      }
    }
    return files
  }

  const newest = async (id: DrawingId): Promise<TrashedFile | null> => {
    await purge()
    for (const stamp of await stamps()) {
      const path = join(root, String(stamp), id)
      if (await exists(path)) return { id, trashedAt: stamp, path }
    }
    return null
  }

  const take = async (file: TrashedFile, to: string): Promise<void> => {
    await mkdir(dirname(to), { recursive: true })
    await moveFile(file.path, to)
    const top = join(root, String(file.trashedAt))
    for (let dir = dirname(file.path); dir.startsWith(top); dir = dirname(dir)) {
      try {
        await rmdir(dir)
      } catch {
        return
      }
    }
  }

  return { put, list, newest, take, purge }
}
