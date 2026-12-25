// The change feed of a folder of files. docs/spikes/live.md measure L2: fs.watch saw every atomic rename
// write on macOS and Linux (200 of 200), so the directory watcher is fs.watch and nothing polls.
//
// It watches the file's directory, never the file: a rename write replaces the inode. One watcher serves
// every drawing of a directory and lives while any of them is watched. An event waits 30 ms, then the file is
// read and a change is reported only when its rev differs from the last one reported for that id. The store's
// own operations report at once (`report`), so their later file events change nothing.
//
// A watcher is not armed the instant fs.watch returns (the spike's first write was missed), so a new
// subscription also reads the file again at 0, 150 and 500 ms and reports what differs. A folder that appears under
// a watch gets the same reads once its watcher is armed. The first subscription to an id takes its baseline from the
// file as it was when `watch` was called (the caller reads it then), so a write made after the call is a change.

import * as fs from 'node:fs'
import { basename, dirname } from 'node:path'
import type { Change, DrawingId, Rev } from '../core/index.js'

const DEBOUNCE_MS = 30
const ARMING_CHECKS_MS = [0, 150, 500]

type Timer = ReturnType<typeof setTimeout>

export interface WatchHub {
  /** `baseline` is the file as it was when the caller subscribed (see `fs-workspace`'s `baselineOf`). */
  watch(id: DrawingId, onChange: (change: Change) => void, baseline: Baseline): () => void
  /** The store itself changed `id`: tell the subscribers now. */
  report(id: DrawingId, rev: Rev | null): void
  /** Stops every watcher and timer. */
  close(): void
}

/** The rev of a file read at some earlier moment: its text was taken then, so a later write is not in it. */
export type Baseline = () => Promise<Rev | null>

export interface WatchHubOptions {
  /** The absolute path of `id` under the real root. */
  pathOf: (id: DrawingId) => string
  /** The rev of the file now, `null` when it is gone. */
  revOf: (path: string) => Promise<Rev | null>
  /** The directory above which none is watched; it exists. */
  root: string
}

interface DirWatch {
  dir: string
  watcher: fs.FSWatcher | null
  ids: Map<DrawingId, number>
  pending: Map<DrawingId, Timer>
}

function exists(path: string): boolean {
  return fs.existsSync(path)
}

export function createWatchHub(options: WatchHubOptions): WatchHub {
  const subscribers = new Map<DrawingId, Set<(change: Change) => void>>()
  const known = new Map<DrawingId, Rev | null>()
  const baselining = new Set<DrawingId>()
  const sequence = new Map<DrawingId, number>()
  const dirs = new Map<string, DirWatch>()
  const timers = new Set<Timer>()
  let closed = false

  const later = (ms: number, action: () => void): Timer => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!closed) action()
    }, ms)
    timers.add(timer)
    return timer
  }

  const deliver = (id: DrawingId, rev: Rev | null): void => {
    for (const listener of Array.from(subscribers.get(id) ?? [])) {
      try {
        listener({ id, rev })
      } catch (error) {
        // One failing listener does not stop the others, and is never rethrown: this runs inside a server.
        console.error(`basalt-ui-draw: a watcher of ${id} failed`, error)
      }
    }
  }

  const apply = (id: DrawingId, rev: Rev | null): void => {
    if (known.has(id) && known.get(id) === rev) return
    known.set(id, rev)
    deliver(id, rev)
  }

  /** Reads the file and reports it; a newer read or own report of the same id makes this one stale. */
  const check = async (
    id: DrawingId,
    silent = false,
    readRev: Baseline = () => options.revOf(options.pathOf(id)),
  ): Promise<void> => {
    const ticket = (sequence.get(id) ?? 0) + 1
    sequence.set(id, ticket)
    let rev: Rev | null
    try {
      rev = await readRev()
    } catch {
      return
    }
    if (closed || sequence.get(id) !== ticket) return
    if (silent) {
      if (!known.has(id)) known.set(id, rev)
      return
    }
    apply(id, rev)
  }

  const report = (id: DrawingId, rev: Rev | null): void => {
    sequence.set(id, (sequence.get(id) ?? 0) + 1)
    apply(id, rev)
  }

  /** The nearest directory above `dir` that exists, down to the root. */
  const nearest = (dir: string): string => {
    let current = dir
    while (!exists(current) && current !== options.root && dirname(current) !== current) {
      current = dirname(current)
    }
    return current
  }

  const schedule = (watch: DirWatch, id: DrawingId): void => {
    if (watch.pending.has(id)) return
    watch.pending.set(
      id,
      later(DEBOUNCE_MS, () => {
        watch.pending.delete(id)
        void check(id)
      }),
    )
  }

  /** Watches `watch.dir`, or the nearest existing directory above it until it exists. */
  const arm = (watch: DirWatch): void => {
    watch.watcher?.close()
    watch.watcher = null
    const target = nearest(watch.dir)
    try {
      const watcher = fs.watch(target, { persistent: false }, (_event, filename) => {
        if (closed) return
        if (target !== watch.dir) {
          // The directory we wait for may exist now; watch it and read everything once.
          arm(watch)
          for (const id of watch.ids.keys()) {
            schedule(watch, id)
            for (const ms of ARMING_CHECKS_MS) {
              later(ms, () => {
                if (subscribers.has(id)) void check(id)
              })
            }
          }
          return
        }
        const name = filename === null || filename === undefined ? null : String(filename)
        for (const id of watch.ids.keys()) {
          if (name === null || basename(id) === name) schedule(watch, id)
        }
      })
      watcher.on('error', () => {
        if (closed || watch.watcher !== watcher) return
        later(DEBOUNCE_MS, () => {
          if (dirs.get(watch.dir) === watch) arm(watch)
        })
      })
      watch.watcher = watcher
    } catch {
      // Neither the directory nor an ancestor can be watched now: the arming checks still run.
    }
  }

  const release = (id: DrawingId, dir: string): void => {
    const watch = dirs.get(dir)
    if (watch === undefined) return
    const count = (watch.ids.get(id) ?? 1) - 1
    if (count > 0) {
      watch.ids.set(id, count)
      return
    }
    watch.ids.delete(id)
    const timer = watch.pending.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.delete(timer)
      watch.pending.delete(id)
    }
    if (watch.ids.size > 0) return
    watch.watcher?.close()
    dirs.delete(dir)
  }

  const watch = (
    id: DrawingId,
    onChange: (change: Change) => void,
    baseline: Baseline,
  ): (() => void) => {
    const dir = dirname(options.pathOf(id))
    let set = subscribers.get(id)
    if (set === undefined) {
      set = new Set()
      subscribers.set(id, set)
    }
    set.add(onChange)

    let entry = dirs.get(dir)
    if (entry === undefined) {
      entry = { dir, watcher: null, ids: new Map(), pending: new Map() }
      dirs.set(dir, entry)
      arm(entry)
    }
    entry.ids.set(id, (entry.ids.get(id) ?? 0) + 1)

    // Nothing known for this id yet: the first subscription's read is the baseline, not a change. A later one
    // finds it pending and leaves it alone, so no later read can replace the baseline.
    if (!known.has(id) && !baselining.has(id)) {
      baselining.add(id)
      void check(id, true, baseline).finally(() => baselining.delete(id))
    }
    for (const ms of ARMING_CHECKS_MS) {
      if (!known.has(id) && ms === 0) continue
      later(ms, () => {
        if (subscribers.get(id)?.has(onChange)) void check(id)
      })
    }

    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      const current = subscribers.get(id)
      current?.delete(onChange)
      if (current?.size === 0) subscribers.delete(id)
      release(id, dir)
    }
  }

  const close = (): void => {
    closed = true
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    for (const entry of dirs.values()) entry.watcher?.close()
    dirs.clear()
    subscribers.clear()
  }

  return { watch, report, close }
}
