// Fakes for the save tests: an editor API that is a list of elements, an engine that serialises and merges them,
// and a clock the test moves by hand. The real editor runs in a browser (tests/browser).

import { deflateSync, crc32 } from 'node:zlib'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { createMemoryWorkspace } from '../../src/core/index.js'
import type { DrawingElement, DrawingFile, Rev, Workspace } from '../../src/core/index.js'
import { DrawProvider } from '../../src/react/index.js'
import type { PreviewFormat, PreviewStore } from '../../src/react/index.js'
import { useLive } from '../../src/react/live/use-live.js'
import { ConflictDialog } from '../../src/react/save/ConflictDialog.js'
import { useAutosave } from '../../src/react/save/use-autosave.js'
import type { Clock, SaveApi, SaveEngine, UseAutosave } from '../../src/react/save/use-autosave.js'
import { storage } from './support.js'

export const ID = 'notes/plan.excalidraw'

export const el = (id: string, over: Partial<DrawingElement> = {}): DrawingElement => ({
  id,
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  ...over,
})

export const docOf = (...elements: DrawingElement[]): DrawingFile => ({
  type: 'excalidraw',
  version: 2,
  elements,
  appState: {},
  files: {},
})

type Change = (elements: readonly DrawingElement[], appState: object, files: object) => void

export interface FakeApi {
  api: SaveApi
  elements(): readonly DrawingElement[]
  /** The views the editor was asked to show. */
  views: unknown[]
  /** The user edits: the editor reports the new elements. */
  edit(elements: readonly DrawingElement[], appState?: object): void
  /** The editor loads a file, as it does with `initialData`; `report` tells of it. */
  load(data: Partial<DrawingFile>): void
  report(): void
  /** The editor unmounted: whoever still holds its API is answered an empty scene. */
  destroy(): void
}

export function fakeApi(initial: readonly DrawingElement[] = []): FakeApi {
  let elements = initial
  let appState: object = { scrollX: 0 }
  let files: Record<string, unknown> = {}
  const subscribers = new Set<Change>()
  const emit = (): void => {
    for (const subscriber of subscribers) subscriber(elements, appState, files)
  }
  const views: unknown[] = []
  const api = {
    getSceneElements: () => elements.filter((element) => !element.isDeleted),
    setViewport: (view: unknown) => void views.push(view),
    onChange(callback: Change) {
      subscribers.add(callback)
      return () => void subscribers.delete(callback)
    },
    getSceneElementsIncludingDeleted: () => elements,
    getAppState: () => appState,
    getFiles: () => files,
    updateScene(scene: { elements?: readonly DrawingElement[]; appState?: object }) {
      if (scene.elements !== undefined) elements = scene.elements
      // the real editor applies app state with React's setState: a read-back right after holds the old one
      if (scene.appState !== undefined) {
        setTimeout(() => {
          appState = { ...appState, ...scene.appState }
          emit()
        }, 0)
      }
      if (scene.elements !== undefined) emit()
    },
    addFiles(added: { id: string }[]) {
      for (const file of added) files[file.id] = file
    },
  } as unknown as SaveApi
  return {
    api,
    views,
    elements: () => elements,
    edit(next, nextAppState) {
      elements = next
      if (nextAppState !== undefined) appState = nextAppState
      emit()
    },
    load(data) {
      elements = data.elements ?? []
      appState = { ...appState, ...data.appState }
      files = { ...data.files }
    },
    report: emit,
    destroy() {
      elements = []
      files = {}
      subscribers.clear()
    },
  }
}

export interface FakeEditor {
  /** What the engine calls `Excalidraw`. */
  Excalidraw(props: FakeEditorProps): ReactElement
  /** The editor mounted last. */
  readonly current: FakeApi
  /** The editor mounted last has loaded its `initialData`; needed only with `byHand`. */
  initialize(): void
}

interface FakeEditorProps {
  initialData?: Partial<DrawingFile>
  onExcalidrawAPI?: (api: unknown) => void
  onInitialize?: (api: unknown) => void
}

/**
 * The editor as a component, with the real one's life: each mount starts empty and hands out its API at once, takes
 * its elements from `initialData` when it initialises, and answers an empty scene once it unmounted.
 */
export function fakeEditor(options: { byHand?: boolean } = {}): FakeEditor {
  let current = fakeApi()
  let initialize = (): void => {}
  function Excalidraw(props: FakeEditorProps): ReactElement {
    const [own] = useState(() => fakeApi())
    const latest = useRef(props)
    useLayoutEffect(() => {
      latest.current = props
    })
    useLayoutEffect(() => {
      current = own
      initialize = () => {
        own.load(latest.current.initialData ?? {})
        latest.current.onInitialize?.(own.api)
        own.report()
      }
      latest.current.onExcalidrawAPI?.(own.api)
      return () => {
        latest.current.onExcalidrawAPI?.(null)
        own.destroy()
      }
    }, [own])
    useEffect(() => {
      if (options.byHand !== true) initialize()
    }, [])
    return <div data-testid="editor" />
  }
  return {
    Excalidraw,
    get current() {
      return current
    },
    initialize: () => initialize(),
  }
}

/** Keeps the higher version of an element both sides have; the local order first, then what only the remote has. */
const reconcile = (
  local: readonly DrawingElement[],
  remote: readonly DrawingElement[],
): DrawingElement[] => {
  const byId = new Map(remote.map((element) => [element.id, element]))
  const merged = local.map((element) => {
    const other = byId.get(element.id)
    byId.delete(element.id)
    return other !== undefined && other.version > element.version ? other : element
  })
  return [...merged, ...byId.values()]
}

/** A 1 x 1 PNG of one RGBA pixel: what the fake engine draws, so a test can read a pixel back. */
function pngOf(pixel: readonly [number, number, number, number]): Blob {
  const chunk = (type: string, data: Uint8Array): Uint8Array<ArrayBuffer> => {
    const body = new Uint8Array(4 + data.length)
    body.set(new TextEncoder().encode(type))
    body.set(data, 4)
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    out.set(body, 4)
    view.setUint32(8 + data.length, crc32(body))
    return out
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, 1)
  view.setUint32(4, 1)
  header.set([8, 6, 0, 0, 0], 8) // 8 bit RGBA
  const scanline = Uint8Array.from([0, ...pixel]) // filter 0, then the pixel
  return new Blob([
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanline)),
    chunk('IEND', new Uint8Array()),
  ])
}

/** The RGBA of the only pixel of a PNG made by the fake engine. */
export async function pixelOf(blob: Blob): Promise<number[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const view = new DataView(bytes.buffer)
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const type = new TextDecoder().decode(bytes.subarray(at + 4, at + 8))
    if (type === 'IDAT') {
      const { inflateSync } = await import('node:zlib')
      return [...inflateSync(bytes.subarray(at + 8, at + 8 + length)).subarray(1)]
    }
    at += 12 + length
  }
  throw new Error('no pixel in this PNG')
}

export interface FakeEngine {
  engine: SaveEngine
  /** Makes the next `exportScene` fail. */
  failPreviews(): void
  exports(): number
}

export function fakeEngine(): FakeEngine {
  let fail = false
  let exported = 0
  const engine = {
    serializeAsJSON: (
      elements: readonly DrawingElement[],
      appState: { viewBackgroundColor?: string },
      files: object,
    ) => {
      const { viewBackgroundColor } = appState
      return JSON.stringify({
        ...docOf(...elements),
        appState: viewBackgroundColor === undefined ? {} : { viewBackgroundColor },
        files,
      })
    },
    restoreElements: (elements: readonly DrawingElement[]) => elements,
    reconcileElements: reconcile,
    // draws one pixel of the page: clear when the export is told to leave the page unpainted, else the page colour
    exportScene: async (request: {
      data: { appState?: { viewBackgroundColor?: string } }
      config?: { canvasBackgroundColor?: string | false }
    }) => {
      exported += 1
      if (fail) throw new Error('no canvas')
      const unpainted = request.config?.canvasBackgroundColor === false
      const page = request.data.appState?.viewBackgroundColor
      return pngOf(
        unpainted ? [0, 0, 0, 0] : page === '#ffec99' ? [255, 236, 153, 255] : [255, 255, 255, 255],
      )
    },
    CaptureUpdateAction: { NEVER: 'NEVER', IMMEDIATELY: 'IMMEDIATELY', EVENTUALLY: 'EVENTUALLY' },
  } as unknown as SaveEngine
  return {
    engine,
    failPreviews() {
      fail = true
    },
    exports: () => exported,
  }
}

/** Time that moves when the test says so. */
export class ManualClock implements Clock {
  private time = 0
  private next = 1
  private readonly timers = new Map<number, { at: number; run: () => void }>()
  private readonly idles: (() => void)[] = []

  now(): number {
    return this.time
  }
  setTimeout(run: () => void, ms: number): unknown {
    const handle = this.next++
    this.timers.set(handle, { at: this.time + ms, run })
    return handle
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number)
  }
  idle(run: () => void): void {
    this.idles.push(run)
  }
  /** Runs what the browser would run when idle. */
  runIdle(): void {
    for (const run of this.idles.splice(0)) run()
  }
  /** Moves time forward, running each timer that falls due in order. */
  advance(ms: number): void {
    const target = this.time + ms
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .toSorted((a, b) => a[1].at - b[1].at)[0]
      if (due === undefined) break
      this.timers.delete(due[0])
      this.time = due[1].at
      due[1].run()
    }
    this.time = target
  }
}

export function recordingPreviews(): PreviewStore & {
  puts: { id: string; rev: Rev; format: PreviewFormat }[]
  blobs: Blob[]
} {
  const puts: { id: string; rev: Rev; format: PreviewFormat }[] = []
  const blobs: Blob[] = []
  return {
    puts,
    blobs,
    get: async () => undefined,
    put: async (id, rev, blob, format) => {
      puts.push({ id, rev, format })
      blobs.push(blob)
    },
  }
}

export interface HostProps {
  workspace: Workspace
  api: SaveApi | null
  initial: { doc: DrawingFile; rev: Rev }
  clock: Clock
  engine: SaveEngine
  previews?: PreviewStore
  /** Also follows the drawing live, as DrawDocument does once the editor is initialised. */
  live?: boolean
  /** Mounts the toast host. */
  toasts?: boolean
  /** Receives the hook's result on every render. */
  into: { current: UseAutosave | null }
}

/** A drawing opened the way DrawDocument opens it, minus the editor itself. */
export function Host(props: HostProps): ReactElement {
  const { workspace, previews, toasts, ...rest } = props
  return (
    <DrawProvider
      workspace={workspace}
      storage={storage}
      {...(previews && { previews })}
      {...(toasts && { toasts })}
    >
      <Open {...rest} />
    </DrawProvider>
  )
}

function Open(props: Omit<HostProps, 'workspace' | 'previews' | 'toasts'>): ReactElement {
  const { api, initial, clock, engine, into, live = false } = props
  const autosave = useAutosave(api, { id: ID, initial, clock, engine: async () => engine })
  useLive(live ? api : null, { id: ID, pull: autosave.pull, getState: autosave.getState })
  into.current = autosave
  return (
    <ConflictDialog
      open={autosave.state.kind === 'conflict'}
      onResolve={(choice) => void autosave.resolve(choice)}
    />
  )
}

/** A memory workspace holding one drawing, with the rev it was saved at. */
export async function seeded(
  doc: DrawingFile = docOf(),
): Promise<{ inner: Workspace; rev: Rev; doc: DrawingFile }> {
  const inner = createMemoryWorkspace()
  const saved = await inner.save(ID, doc, null)
  if (!saved.ok) throw new Error('seed failed')
  return { inner, rev: saved.rev, doc }
}
