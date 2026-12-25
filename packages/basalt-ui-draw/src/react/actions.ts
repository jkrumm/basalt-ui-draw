// What a person can do to the tree of drawings. Each action goes through the workspace and then says what
// happened as a typed event, so a tab, a recent list or a favourite that holds an id can follow it. Nothing
// here deletes for good: a delete is a move to the trash, which the workspace keeps for 30 days.

import { notify } from 'basalt-ui'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { WorkspaceError } from '../core/index.js'
import type { DrawingFile, DrawingId, Listing } from '../core/index.js'
import { useDraw } from './DrawProvider.js'
import type { DrawContextValue } from './DrawProvider.js'
import { moveDocument } from './save/documents.js'
import { renameTabs } from './tabs/tab-state.js'
import {
  baseName,
  drawingsUnder,
  folderOf,
  isUnder,
  joinId,
  rewritePrefs,
  uniqueName,
  withExtension,
} from './tree-model.js'

/** How often a visible page asks the workspace again: a file an agent made shows within this. */
export const LIST_INTERVAL_MS = 10_000

export type DrawEvent =
  | { type: 'moved'; from: DrawingId; to: DrawingId }
  | { type: 'trashed'; id: DrawingId }
  | { type: 'restored'; id: DrawingId }

const subscribers = new Set<(event: DrawEvent) => void>()

/** Calls `cb` for every event of every provider on the page; returns the unsubscribe. */
export function subscribeDrawEvents(cb: (event: DrawEvent) => void): () => void {
  subscribers.add(cb)
  return () => void subscribers.delete(cb)
}

function emit(event: DrawEvent): void {
  for (const subscriber of subscribers) {
    try {
      subscriber(event)
    } catch (error) {
      // One subscriber failing must not stop the others, nor leave a move half reported.
      queueMicrotask(() => {
        throw error
      })
    }
  }
}

export interface DrawActions {
  /** A new empty drawing in `folder` (`''` is the top); its id, or `undefined` after a toast that says why not. */
  create(input: { folder: string }): Promise<DrawingId | undefined>
  /** A new folder in `parent`; it exists for this session only, until a drawing is put in it. `undefined` after a toast that says why not. */
  createFolder(input: { parent: string }): Promise<string | undefined>
  /** `name` is the new last segment: a drawing's name (the extension is added) or a folder's. */
  rename(id: string, name: string): Promise<void>
  /** Drawings and folders into `folder` (`''` is the top). */
  move(ids: readonly string[], folder: string): Promise<void>
  trash(ids: readonly string[]): Promise<void>
  restore(ids: readonly DrawingId[]): Promise<void>
}

interface Failure {
  id: string
  message: string
}

const emptyDrawing = (): DrawingFile => ({
  type: 'excalidraw',
  version: 2,
  elements: [],
  appState: {},
  files: {},
})

function messageOf(error: unknown): string {
  if (error instanceof WorkspaceError) return error.message
  return error instanceof Error ? error.message : String(error)
}

/** One toast for every failure of one action: the count in the message, each cause behind Details. */
function report(verb: string, total: number, failures: readonly Failure[]): void {
  if (failures.length === 0) return
  const message =
    failures.length === total
      ? `Could not ${verb} ${total === 1 ? 'it' : `any of ${total}`}`
      : `Could not ${verb} ${failures.length} of ${total}`
  notify('error', {
    message,
    details: failures.map((failure) => `${failure.id}: ${failure.message}`),
  })
}

interface Resolved {
  drawings: DrawingId[]
  /** Folders among the ids; a folder's drawings are in `drawings` too. */
  folders: string[]
}

function resolve(ids: readonly string[], listing: Listing): Resolved {
  const known = new Set(listing.drawings.map((entry) => entry.id))
  const drawings = new Set<DrawingId>()
  const folders: string[] = []
  for (const id of ids) {
    if (known.has(id)) drawings.add(id)
    else {
      folders.push(id)
      for (const inside of drawingsUnder(listing, id)) drawings.add(inside)
    }
  }
  return { drawings: [...drawings], folders }
}

export function createDrawActions(draw: DrawContextValue): DrawActions {
  const { workspace, prefs, recents, tabs, session } = draw
  const stale = (): void => session.listStale.emit()

  /** Stores what an open drawing has unsaved, under the id it has now; throws when that does not work. */
  async function store(id: DrawingId): Promise<void> {
    const open = session.documents.get(id)
    if (open === undefined || open.getState().kind === 'saved') return
    await open.flush()
    if (open.getState().kind !== 'saved') throw new Error('its latest changes are not saved')
  }

  async function relocate(
    pairs: readonly { from: DrawingId; to: DrawingId }[],
    folderMoves: readonly { from: string; to: string }[],
  ): Promise<Failure[]> {
    const failures: Failure[] = []
    const done = new Map<DrawingId, DrawingId>()
    for (const { from, to } of pairs) {
      try {
        // a trashed drawing with unsaved changes frees its name; taking it would show and save them as this one's
        if (session.documents.has(to)) {
          throw new Error(
            'a drawing with that name, perhaps in the trash, is open or has unsaved changes',
          )
        }
        await store(from)
        await workspace.move(from, to)
        done.set(from, to)
        // before the event: the host opens the drawing under its new id then
        moveDocument(session.documents, from, to)
        emit({ type: 'moved', from, to })
      } catch (error) {
        failures.push({ id: from, message: messageOf(error) })
      }
    }

    // A folder follows only when every drawing in it did; a half-moved folder keeps its old id.
    const followed = folderMoves.filter(
      ({ from }) => !pairs.some((pair) => isUnder(pair.from, from) && !done.has(pair.from)),
    )
    // A folder's own name may end in .excalidraw, so what is under a followed folder follows it, whatever it is called.
    const inFolder = (id: string): string => {
      const hit = followed.find(({ from }) => isUnder(id, from))
      return hit === undefined ? id : hit.to + id.slice(hit.from.length)
    }
    const renamed = (id: string): string => done.get(id) ?? inFolder(id)

    const before = prefs.get()
    const after = rewritePrefs(before, renamed)
    if (after !== before) prefs.set(after)
    const opened = recents.get()
    if (opened.some(({ id }) => renamed(id) !== id)) {
      recents.set(opened.map((entry) => ({ ...entry, id: renamed(entry.id) })))
    }

    const held = tabs.get()
    const followedTabs = renameTabs(held, renamed)
    if (followedTabs !== held) tabs.set(followedTabs)

    const folders = session.folders.get()
    if ([...folders].some((path) => renamed(path) !== path)) {
      session.folders.set(new Set([...folders].map(renamed)))
    }
    stale()
    return failures
  }

  async function create({ folder }: { folder: string }): Promise<DrawingId | undefined> {
    try {
      for (let n = 1; n <= 200; n += 1) {
        const name = n === 1 ? 'Untitled' : `Untitled ${n}`
        const id = joinId(folder, withExtension(name))
        // a trashed drawing with unsaved changes frees its name in the workspace, and keeps them for a restore
        if (session.documents.has(id)) continue
        const result = await workspace.save(id, emptyDrawing(), null)
        if (!result.ok) continue
        stale()
        return id
      }
      throw new WorkspaceError('exists', 'no free name for a new drawing')
    } catch (error) {
      notify('error', { message: `Could not create a drawing: ${messageOf(error)}` })
      return undefined
    }
  }

  async function createFolder({ parent }: { parent: string }): Promise<string | undefined> {
    try {
      const listing = await workspace.list()
      const known = new Set([...listing.folders, ...session.folders.get()])
      const name = uniqueName('New folder', (candidate) => known.has(joinId(parent, candidate)))
      const path = joinId(parent, name)
      session.folders.set(new Set([...session.folders.get(), path]))
      return path
    } catch (error) {
      notify('error', { message: `Could not create a folder: ${messageOf(error)}` })
      return undefined
    }
  }

  async function rename(id: string, name: string): Promise<void> {
    const typed = name.trim()
    if (typed === '') return
    if (typed.includes('/') || typed.includes('\\')) {
      notify('error', { message: 'A name has no / or \\' })
      return
    }
    try {
      const listing = await workspace.list()
      const { drawings, folders } = resolve([id], listing)
      const parent = folderOf(id)
      if (folders.length === 0) {
        const to = joinId(parent, withExtension(typed))
        if (to === id) return
        report('rename', 1, await relocate([{ from: id, to }], []))
        return
      }
      const to = joinId(parent, typed)
      if (to === id) return
      const pairs = drawings.map((from) => ({ from, to: to + from.slice(id.length) }))
      report('rename', Math.max(pairs.length, 1), await relocate(pairs, [{ from: id, to }]))
    } catch (error) {
      notify('error', { message: `Could not rename: ${messageOf(error)}` })
    }
  }

  async function move(ids: readonly string[], folder: string): Promise<void> {
    try {
      const listing = await workspace.list()
      const pairs: { from: DrawingId; to: DrawingId }[] = []
      const folderMoves: { from: string; to: string }[] = []
      const failures: Failure[] = []
      // A drawing selected with its own folder goes with the folder, once.
      const known = new Set(listing.drawings.map((entry) => entry.id))
      const selectedFolders = ids.filter((id) => !known.has(id))
      const roots = new Set(
        ids.filter((id) => !selectedFolders.some((folder) => folder !== id && isUnder(id, folder))),
      )
      for (const id of roots) {
        const { drawings, folders } = resolve([id], listing)
        const to = joinId(folder, baseName(id))
        if (folders.length > 0 && isUnder(folder, id)) {
          failures.push({ id, message: 'a folder cannot move into itself' })
          continue
        }
        if (to === id) continue
        if (folders.length > 0) folderMoves.push({ from: id, to })
        for (const from of drawings) pairs.push({ from, to: to + from.slice(id.length) })
      }
      const total = pairs.length + failures.length
      report('move', total, [...failures, ...(await relocate(pairs, folderMoves))])
    } catch (error) {
      notify('error', { message: `Could not move: ${messageOf(error)}` })
    }
  }

  async function trash(ids: readonly string[]): Promise<void> {
    try {
      const listing = await workspace.list()
      const { drawings, folders } = resolve(ids, listing)
      const trashed: DrawingId[] = []
      const failures: Failure[] = []
      for (const id of drawings) {
        try {
          await store(id)
          await workspace.trash(id)
          trashed.push(id)
          emit({ type: 'trashed', id })
        } catch (error) {
          failures.push({ id, message: messageOf(error) })
        }
      }
      const gone = session.folders.get()
      if ([...gone].some((path) => folders.some((folder) => isUnder(path, folder)))) {
        session.folders.set(
          new Set([...gone].filter((path) => !folders.some((folder) => isUnder(path, folder)))),
        )
      }
      stale()
      report('move to trash', drawings.length, failures)
      if (trashed.length > 0) {
        notify('info', {
          message: 'Moved to trash',
          undo: { revert: () => restore(trashed) },
        })
      }
    } catch (error) {
      notify('error', { message: `Could not move to trash: ${messageOf(error)}` })
    }
  }

  async function restore(ids: readonly DrawingId[]): Promise<void> {
    const failures: Failure[] = []
    for (const id of ids) {
      try {
        await workspace.restore(id)
        emit({ type: 'restored', id })
      } catch (error) {
        failures.push({ id, message: messageOf(error) })
      }
    }
    stale()
    report('restore', ids.length, failures)
  }

  return { create, createFolder, rename, move, trash, restore }
}

export function useDrawActions(): DrawActions {
  return createDrawActions(useDraw())
}

export interface DrawList {
  /** `null` until the first answer. */
  listing: Listing | null
  /** Folders made in this session, which no drawing holds yet. */
  sessionFolders: ReadonlySet<string>
  /** The last failed `list()`; the listing before it stays. */
  error: unknown
  /** The clock (epoch ms) when `listing` was last read, at most a minute behind: what a "days left" counts from. */
  readAt: number
  refresh(): void
}

/** How old `readAt` may grow while the listing stays the same. */
const READ_AT_MAX_AGE_MS = 60_000

function sameListing(a: Listing | null, b: Listing): boolean {
  if (a === null) return false
  return (
    a.folders.length === b.folders.length &&
    a.folders.every((folder, i) => folder === b.folders[i]) &&
    a.drawings.length === b.drawings.length &&
    a.drawings.every(
      (entry, i) =>
        entry.id === b.drawings[i]?.id &&
        entry.rev === b.drawings[i]?.rev &&
        entry.trashedAt === b.drawings[i]?.trashedAt,
    )
  )
}

/**
 * The workspace's listing, kept fresh: read on mount, after every action, when the window takes focus or
 * the page becomes visible, and every 10 s while it is visible (`watch` is per drawing, so this is how a
 * file an agent created shows).
 */
export function useDrawList(options: { trash?: boolean } = {}): DrawList {
  const { trash = false } = options
  const { workspace, session } = useDraw()
  const [state, setState] = useState<{ listing: Listing | null; error: unknown; readAt: number }>({
    listing: null,
    error: null,
    readAt: 0,
  })
  const sessionFolders = useSyncExternalStore(
    session.folders.subscribe,
    session.folders.get,
    session.folders.get,
  )

  useEffect(() => {
    let live = true
    let latest = 0
    const load = async (): Promise<void> => {
      latest += 1
      const mine = latest
      try {
        const listing = await workspace.list(trash ? { trash: true } : undefined)
        // An older answer that arrives late never replaces a newer one.
        if (!live || mine !== latest) return
        // The same files keep the same object, so a tick that changed nothing renders nothing (but `readAt`, once a minute).
        const readAt = Date.now()
        setState((old) =>
          sameListing(old.listing, listing)
            ? old.error === null && readAt - old.readAt < READ_AT_MAX_AGE_MS
              ? old
              : { ...old, error: null, readAt }
            : { listing, error: null, readAt },
        )
      } catch (error) {
        if (live && mine === latest) setState((old) => ({ ...old, error }))
      }
    }
    const reload = (): void => void load()
    const tick = (): void => {
      if (document.visibilityState === 'visible') reload()
    }
    reload()
    const unsubscribe = session.listStale.subscribe(reload)
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', tick)
    const timer = setInterval(tick, LIST_INTERVAL_MS)
    return () => {
      live = false
      unsubscribe()
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', tick)
      clearInterval(timer)
    }
  }, [workspace, session, trash])

  return { ...state, sessionFolders, refresh: session.listStale.emit }
}
