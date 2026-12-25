// Autosave of one open drawing. Excalidraw's onChange fires on every render (excalidraw issue 3014), so a change is
// told by the scene hash of the elements and files plus the page colour: scroll, zoom and selection never save. Every save names
// the rev the edit started from (D7); a mismatch is a conflict the user answers in the dialog, or that `pull` answers by
// merging when a change of the drawing is reported.

import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type {
  BinaryFileData,
  BinaryFiles,
  AppState,
  ExcalidrawImperativeAPI,
} from '@excalidraw/excalidraw/types'
import { useState } from 'react'
import { sceneHash } from '../../core/index.js'
import type {
  DrawingElement,
  DrawingFile,
  DrawingFileEntry,
  DrawingId,
  Rev,
  Workspace,
} from '../../core/index.js'
import { loadEngine } from '../canvas/engine.js'
import type { Engine } from '../canvas/engine.js'
import type { PreviewStore } from '../DrawProvider.js'
import { useDraw } from '../DrawProvider.js'
import {
  displayPage,
  isDefaultPage,
  storedAppState,
  storedPageOf,
  SURFACE_PAGE,
} from '../theme/page.js'
import { createLabelLayouts } from './label-layout.js'
import { storePreview } from './preview.js'
import { keepStoredForm } from './stored-form.js'
import { useSaver } from './use-saver.js'

/** The debounce between the last change and its save. */
export const DEBOUNCE_MS = 1500

/** What saving needs of the editor module; `loadEngine` is the real one. */
export type SaveEngine = Pick<
  Engine,
  | 'reconcileElements'
  | 'restoreElements'
  | 'serializeAsJSON'
  | 'exportScene'
  | 'CaptureUpdateAction'
>

/** The part of the editor's API autosave reads and writes. */
export type SaveApi = Pick<
  ExcalidrawImperativeAPI,
  | 'onChange'
  | 'getSceneElementsIncludingDeleted'
  | 'getAppState'
  | 'getFiles'
  | 'updateScene'
  | 'addFiles'
>

export type SaveState =
  /** No drawing is open: it is being read, or it did not open. Only `DrawDocument` reports it. */
  | { kind: 'closed' }
  | { kind: 'saved'; at?: number }
  | { kind: 'saving' }
  | { kind: 'unsaved' }
  | { kind: 'conflict' }
  | { kind: 'error'; message: string }

/** The three answers to a conflict. */
export type ConflictChoice = 'merge' | 'mine' | 'theirs'

/** The clock autosave runs on; tests hand in their own. */
export interface Clock {
  now(): number
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  /** Runs `run` when the browser is idle. */
  idle(run: () => void): void
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  idle(run) {
    const { requestIdleCallback } = globalThis as {
      requestIdleCallback?: (cb: () => void, options: { timeout: number }) => number
    }
    if (requestIdleCallback === undefined) globalThis.setTimeout(run, 0)
    else requestIdleCallback(run, { timeout: 5000 })
  },
}

export interface AutosaverOptions {
  workspace: Workspace
  id: DrawingId
  /** The document as read and its rev: the base of the first save. */
  initial: { doc: DrawingFile; rev: Rev }
  previews?: PreviewStore | undefined
  debounceMs?: number | undefined
  engine?: (() => Promise<SaveEngine>) | undefined
  clock?: Clock | undefined
}

export interface Autosaver {
  /** The drawing it saves; `moveTo` changes it. */
  getId(): DrawingId
  getState(): SaveState
  subscribe(listener: () => void): () => void
  /** Follows an editor: starts watching its changes. Returns the stop. */
  attach(api: SaveApi): () => void
  /** Lets go of the editor at once: one that unmounted answers an empty scene. The last scene it reported stays. */
  detach(): void
  /** The scene held now as the document a save would write, for the next editor to open. */
  unsavedDoc(): Promise<DrawingFile>
  /** The drawing has a new id: what is unsaved goes there. */
  moveTo(id: DrawingId): void
  /** Saves what is unsaved now; resolves when that save, and the one a change during it queued, ended. */
  flush(): Promise<void>
  /** Answers a conflict. Does nothing without one. */
  resolve(choice: ConflictChoice): Promise<void>
  /**
   * Takes over what another writer stored: when the drawing's rev is not the one this editor builds on, it is read
   * and merged into the scene (`reconcileElements`) with no undo step, unsaved local changes are kept and saved on
   * top, and a waiting conflict is answered by that merge. `rev` is what a change reported, so the editor's own
   * save needs no read; without it the drawing is read. Resolves `true` when the scene took a remote change.
   */
  pull(rev?: Rev): Promise<boolean>
  /**
   * Starts the page listeners (hide, leave). The stop lets go of the editor and flushes; the listeners stay until
   * the drawing is saved or given up.
   */
  start(): () => void
  /** The unsaved changes are given up: once no editor shows them, the page no longer warns about them. */
  abandon(): void
}

interface Snapshot {
  elements: readonly ExcalidrawElement[]
  appState: AppState
  files: BinaryFiles
}

/** The document the other writer left behind. */
interface Pending {
  rev: Rev
  doc: DrawingFile
}

const isImage = (element: { type: string }): boolean => element.type === 'image'

/**
 * The scene hash of the visible elements and the files they use. A file no element uses is left out, so the
 * editor holding on to an image a conflict removed does not read as a change.
 */
export function hashOf(
  elements: readonly { id: string; type: string; isDeleted: boolean }[],
  files: Readonly<Record<string, unknown>> | null | undefined,
): string {
  const visible = elements.filter((element) => !element.isDeleted)
  const used = new Set(visible.filter(isImage).map((e) => (e as { fileId?: unknown }).fileId))
  const kept = Object.fromEntries(Object.entries(files ?? {}).filter(([key]) => used.has(key)))
  return sceneHash({
    type: 'excalidraw',
    version: 2,
    elements: visible as unknown as DrawingElement[],
    files: kept as Record<string, DrawingFileEntry>,
  })
}

/** A page colour as a change is told by it: the default, a missing one and the shown transparent are one. */
const pageKey = (colour: unknown): string =>
  isDefaultPage(colour) || colour === SURFACE_PAGE ? 'default' : String(colour)

const docPageKey = (doc: DrawingFile): string => pageKey(doc.appState?.['viewBackgroundColor'])

/** The other writer's elements as this editor holds them; the images it lacks are added to it. */
function adopt(editor: SaveApi, engine: SaveEngine, doc: DrawingFile) {
  const known = editor.getFiles()
  const missing = Object.values(doc.files ?? {}).filter((file) => !(file.id in known))
  if (missing.length > 0) editor.addFiles(missing as unknown as BinaryFileData[])
  return engine.restoreElements(doc.elements as never, null)
}

const visibleIds = (elements: readonly { id: string; isDeleted: boolean }[]): Set<string> =>
  new Set(elements.filter((element) => !element.isDeleted).map((element) => element.id))

/**
 * Puts the merge of the scene and the other writer's elements into the editor, outside its undo history. `base`
 * names the elements of the revision this editor builds on: a tombstone of an element it lacks is a deletion that
 * is saved already (a save keeps deleted elements), so it must not outvote a writer that brings the element back.
 */
function mergeInto(
  editor: SaveApi,
  engine: SaveEngine,
  remote: ReturnType<typeof adopt>,
  base: ReadonlySet<string>,
): void {
  const returning = new Set(remote.map((element) => element.id))
  const local = editor
    .getSceneElementsIncludingDeleted()
    .filter((element) => !element.isDeleted || base.has(element.id) || !returning.has(element.id))
  const merged = engine.reconcileElements(local as never, remote as never, editor.getAppState())
  editor.updateScene({ elements: merged, captureUpdate: engine.CaptureUpdateAction.NEVER })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createAutosaver(options: AutosaverOptions): Autosaver {
  const { workspace, initial, previews } = options
  let id = options.id
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS
  const getEngine = options.engine ?? (loadEngine as () => Promise<SaveEngine>)
  const clock = options.clock ?? realClock
  /** What a transparent page stores again: the page of the last stored revision that is shown transparent. */
  let page = storedPageOf({})
  const adoptPage = (doc: DrawingFile): void => {
    const colour = storedPageOf(doc)
    if (displayPage(colour) === SURFACE_PAGE) page = colour
  }
  adoptPage(initial.doc)
  /**
   * The page colour put into the editor, which applies it later: until it reports it, a read-back that still
   * holds one of the colours it had before counts as `to`.
   */
  let shownPage: { to: string; before: Set<unknown> } | null = null

  /** Where the labels of the stored revisions sit; an undo in the editor lays them out anew. */
  const labels = createLabelLayouts()
  labels.remember(initial.doc.elements)
  /** The editor module once it is loaded, for what `onChange` must do at once. */
  let loaded: SaveEngine | null = null

  let api: SaveApi | null = null
  let latest: Snapshot | null = null
  let baseRev: Rev = initial.rev
  /** The document `baseRev` names: a save writes over it in its own form (`keepStoredForm`). */
  let stored = initial.doc
  let savedHash = `${hashOf(initial.doc.elements, initial.doc.files)} ${docPageKey(initial.doc)}`
  /** The elements of the revision `baseRev` names, deleted ones left out. */
  let baseIds = visibleIds(initial.doc.elements)
  let state: SaveState = { kind: 'saved' }
  let pending: Pending | null = null
  let timer: unknown
  /** The scene hash `onChange` last started the debounce for. */
  let scheduledHash = ''
  let inFlight: Promise<void> | null = null
  /** The scene hash of the save in flight. */
  let inFlightHash = ''
  let queued = false
  /** The pulls run one after the other. */
  let pulls: Promise<unknown> = Promise.resolve()
  let previewToken = 0
  let started = false
  let abandoned = false
  const listeners = new Set<() => void>()

  const set = (next: SaveState): void => {
    state = next
    releasePage()
    for (const listener of listeners) listener()
  }

  const clearTimer = (): void => {
    if (timer === undefined) return
    clock.clearTimeout(timer)
    timer = undefined
  }

  const schedule = (): void => {
    clearTimer()
    timer = clock.setTimeout(() => {
      timer = undefined
      void flush()
    }, debounceMs)
  }

  const withShownPage = (appState: AppState): AppState => {
    if (shownPage === null) return appState
    if (shownPage.before.has(appState.viewBackgroundColor)) {
      return { ...appState, viewBackgroundColor: shownPage.to }
    }
    shownPage = null
    return appState
  }

  const storedColour = (appState: AppState): string =>
    pageKey(storedAppState(appState, page).viewBackgroundColor)

  /** What a change is told by: the scene hash and the page colour. */
  const keyOf = (
    elements: Parameters<typeof hashOf>[0],
    appState: AppState,
    files: BinaryFiles,
  ): string => `${hashOf(elements, files)} ${storedColour(appState)}`

  /** The page of `doc` goes into the editor, outside its undo history. */
  const showPage = (editor: SaveApi, engine: SaveEngine, doc: DrawingFile): void => {
    const to = displayPage(storedPageOf(doc))
    const before = new Set(shownPage?.before)
    if (shownPage !== null) before.add(shownPage.to)
    before.add(editor.getAppState().viewBackgroundColor)
    before.delete(to)
    shownPage = { to, before }
    editor.updateScene({
      appState: { viewBackgroundColor: to },
      captureUpdate: engine.CaptureUpdateAction.NEVER,
    })
  }

  /** The live editor, else the last scene it reported. */
  const snapshot = (): Snapshot | null => {
    if (api === null) return latest
    try {
      return {
        elements: api.getSceneElementsIncludingDeleted(),
        appState: withShownPage(api.getAppState()),
        files: api.getFiles(),
      }
    } catch {
      return latest
    }
  }

  /** Puts re-laid labels back, outside the undo history; the editor then reports the change again. */
  const restoreLabels = (appState: AppState): void => {
    if (api === null || loaded === null || appState.editingTextElement) return
    const elements = labels.restore(api.getSceneElementsIncludingDeleted())
    if (elements === null) return
    api.updateScene({ elements, captureUpdate: loaded.CaptureUpdateAction.NEVER })
  }

  const onChange = (
    elements: readonly ExcalidrawElement[],
    reported: AppState,
    files: BinaryFiles,
  ): void => {
    restoreLabels(reported)
    const appState = withShownPage(reported)
    latest = { elements, appState, files }
    if (pending !== null) return // the dialog or a pull decides; the changes stay in the editor
    const hash = keyOf(elements, appState, files)
    if (inFlight !== null) {
      // exactly one more save follows the one in flight, also when the scene went back to what was saved before it
      if (hash !== inFlightHash) queued = true
      return
    }
    if (hash === savedHash) {
      // back at what is saved: nothing is left to write
      if (state.kind === 'unsaved' || state.kind === 'error') {
        clearTimer()
        set({ kind: 'saved' })
      }
      return
    }
    // The editor reports the same scene again and again while idle. Only a changed one restarts the wait, else it
    // never runs out; one that failed to save waits for a change or Retry.
    if (hash === scheduledHash && (timer !== undefined || state.kind === 'error')) return
    scheduledHash = hash
    if (state.kind !== 'unsaved') set({ kind: 'unsaved' })
    schedule()
  }

  const queueStoredPreview = (rev: Rev, scene: Snapshot, engine: SaveEngine): void => {
    if (previews === undefined) return
    const token = ++previewToken
    clock.idle(() => {
      if (token !== previewToken) return // a newer save came first: its preview is the one worth drawing
      void storePreview({ id, rev, scene, engine, previews })
    })
  }

  /** The editor shows a default page as transparent; the file and its preview keep the page it stores. */
  const storedScene = (shown: Snapshot): Snapshot => ({
    ...shown,
    appState: storedAppState(shown.appState, page),
  })

  /** `scene` as the file a save writes. */
  const docOf = (engine: SaveEngine, scene: Snapshot): DrawingFile =>
    keepStoredForm(
      stored,
      JSON.parse(
        engine.serializeAsJSON(scene.elements, scene.appState, scene.files, 'local'),
      ) as DrawingFile,
    )

  async function persist(shown: Snapshot, hash: string): Promise<void> {
    set({ kind: 'saving' })
    const scene = storedScene(shown)
    const target = id
    try {
      const engine = await getEngine()
      const doc = docOf(engine, scene)
      const result = await workspace.save(target, doc, baseRev)
      if (result.ok) {
        baseRev = result.rev
        stored = doc
        adoptPage(doc)
        labels.remember(doc.elements)
        savedHash = hash
        baseIds = visibleIds(doc.elements)
        // with a change queued it is not saved yet, and a listener must not take it for that
        set(queued ? { kind: 'unsaved' } : { kind: 'saved', at: clock.now() })
        queueStoredPreview(result.rev, scene, engine)
        return
      }
      pending = result.conflict
      set({ kind: 'conflict' })
    } catch (error) {
      if (target !== id) queued = true // the drawing moved away under this save: once more, to where it is now
      set({ kind: 'error', message: messageOf(error) })
    }
  }

  async function save(): Promise<void> {
    clearTimer()
    if (pending !== null) return
    if (inFlight !== null) {
      queued = true
      return inFlight
    }
    if (state.kind === 'saved') return // nothing changed since: a page hide must not rewrite an untouched drawing
    const scene = snapshot()
    if (scene === null) return
    const hash = keyOf(scene.elements, scene.appState, scene.files)
    if (hash === savedHash) {
      if (state.kind === 'unsaved' || state.kind === 'error') set({ kind: 'saved' })
      return
    }
    inFlightHash = hash
    inFlight = persist(scene, hash).finally(() => {
      inFlight = null
      if (!queued) return
      queued = false
      if (pending !== null) return
      set({ kind: 'unsaved' })
      schedule()
    })
    return inFlight
  }

  async function flush(): Promise<void> {
    await save()
    // a change during that save queued one more: it runs now, not after the debounce
    if (timer !== undefined && pending === null) await save()
  }

  async function resolve(choice: ConflictChoice): Promise<void> {
    const other = pending
    if (other === null || api === null) return
    const editor = api
    const engine = await getEngine()
    if (pending !== other || api !== editor) return // a pull answered it meanwhile, or the editor closed
    const remote = adopt(editor, engine, other.doc)
    if (choice !== 'mine') labels.remember(other.doc.elements)
    // their colour: always with "theirs", with "merge" when this editor did not change its own
    const colour = storedColour(withShownPage(editor.getAppState()))
    const takesPage =
      colour !== docPageKey(other.doc) &&
      (choice === 'theirs' || (choice === 'merge' && colour === docPageKey(stored)))
    // the base moves only once the scene holds the answer: a throwing merge leaves the conflict waiting
    if (choice === 'merge') mergeInto(editor, engine, remote, baseIds)
    if (choice === 'theirs') {
      editor.updateScene({ elements: remote, captureUpdate: engine.CaptureUpdateAction.NEVER })
    }
    adoptPage(other.doc)
    if (takesPage) showPage(editor, engine, other.doc)
    latest = snapshot() // the editor reports it only later, and may close before
    pending = null
    baseRev = other.rev // the next save builds on the other writer's, so nothing of theirs is lost silently
    stored = other.doc
    baseIds = visibleIds(other.doc.elements)
    savedHash = `${hashOf(remote, other.doc.files)} ${docPageKey(other.doc)}`

    if (choice === 'theirs') {
      set({ kind: 'saved', at: clock.now() })
      return
    }
    set({ kind: 'unsaved' })
    await flush()
  }

  /** The stored drawing when it is not the one this editor builds on, else `null`. */
  async function readRemote(rev: Rev | undefined): Promise<Pending | null> {
    for (;;) {
      // only with no save in flight does `baseRev` name the last save of this editor
      for (let running = inFlight; running !== null; running = inFlight) await running
      if (rev === baseRev) return null
      const before = baseRev
      const read = await workspace.read(id)
      if (inFlight !== null || baseRev !== before) continue // the read is older than a save: read again
      return read.rev === baseRev ? null : read
    }
  }

  async function take(rev: Rev | undefined): Promise<boolean> {
    const editor = api
    if (editor === null) return false
    const engine = await getEngine()
    const other = await readRemote(rev)
    if (other === null || api !== editor) return false
    // nothing awaits from here on, so no save can start between the merge and the new base
    const remote = adopt(editor, engine, other.doc)
    labels.remember(other.doc.elements) // before the merge: the editor reports it with these labels
    const colour = storedColour(withShownPage(editor.getAppState()))
    const takesPage = colour === docPageKey(stored) && colour !== docPageKey(other.doc)
    mergeInto(editor, engine, remote, baseIds) // first: a throwing merge must leave the base on what the scene holds
    adoptPage(other.doc)
    if (takesPage) showPage(editor, engine, other.doc)
    latest = snapshot()
    pending = null
    baseRev = other.rev
    stored = other.doc
    baseIds = visibleIds(other.doc.elements)
    savedHash = `${hashOf(remote, other.doc.files)} ${docPageKey(other.doc)}`
    if (latest !== null && keyOf(latest.elements, latest.appState, latest.files) === savedHash) {
      clearTimer()
      set({ kind: 'saved', at: clock.now() })
    } else {
      set({ kind: 'unsaved' })
      schedule()
    }
    return true
  }

  const pull = (rev?: Rev): Promise<boolean> => {
    const next = pulls.then(() => take(rev))
    pulls = next.catch(() => undefined)
    return next
  }

  const attach = (editor: SaveApi): (() => void) => {
    api = editor
    shownPage = null // another editor starts from the document it is handed
    void getEngine().then(
      (engine) => (loaded = engine),
      () => undefined, // a save reports an editor that does not load
    )
    const stop = editor.onChange(onChange)
    return () => {
      stop()
      if (api === editor) api = null
    }
  }

  const detach = (): void => {
    api = null
  }

  async function unsavedDoc(): Promise<DrawingFile> {
    const engine = await getEngine()
    const scene = snapshot()
    return scene === null ? stored : docOf(engine, storedScene(scene))
  }

  const moveTo = (next: DrawingId): void => {
    if (next === id) return
    id = next
    if (state.kind !== 'error') return // a save that is due goes to the new id, one in flight repeats when it fails
    set({ kind: 'unsaved' })
    schedule()
  }

  const onHide = (): void => {
    if (document.visibilityState === 'hidden') void flush()
  }
  const onLeave = (event: BeforeUnloadEvent): void => {
    if (state.kind === 'saved') return
    event.preventDefault()
    event.returnValue = ''
  }

  /** Drops the page listeners once no editor shows the drawing and nothing of it is left to save. */
  function releasePage(): void {
    if (started || (state.kind !== 'saved' && !abandoned)) return
    document.removeEventListener('visibilitychange', onHide)
    window.removeEventListener('beforeunload', onLeave)
  }

  const start = (): (() => void) => {
    started = true
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      started = false
      detach() // before the flush: the editor is unmounted and holds nothing any more
      void flush()
      releasePage()
    }
  }

  const abandon = (): void => {
    abandoned = true
    releasePage()
  }

  return {
    getId: () => id,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    attach,
    detach,
    unsavedDoc,
    moveTo,
    flush,
    resolve,
    pull,
    start,
    abandon,
  }
}

export interface UseAutosaveOptions {
  id: DrawingId
  initial: { doc: DrawingFile; rev: Rev }
  debounceMs?: number | undefined
  engine?: (() => Promise<SaveEngine>) | undefined
  clock?: Clock | undefined
}

export interface UseAutosave {
  state: SaveState
  /** The state now, also after an await in a handler, where `state` is the one of the last render. */
  getState(): SaveState
  flush(): Promise<void>
  /** Saves again after an error. */
  retry(): Promise<void>
  resolve(choice: ConflictChoice): Promise<void>
  /** The autosaver's `pull`; `useLive` calls it on every change of the drawing. */
  pull(rev?: Rev): Promise<boolean>
}

/**
 * Saves the open drawing of `id` as it changes. Give it the editor's API once it is ready; one hook per
 * mounted drawing (key the host by `id`). `flush` is for a host that must be sure the drawing is saved.
 */
export function useAutosave(api: SaveApi | null, options: UseAutosaveOptions): UseAutosave {
  const { workspace, previews } = useDraw()
  const [saver] = useState(() => createAutosaver({ workspace, previews, ...options }))
  return useSaver(saver, api)
}
