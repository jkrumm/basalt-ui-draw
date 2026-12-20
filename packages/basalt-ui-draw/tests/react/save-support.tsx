// Fakes for the save tests: an editor API that is a list of elements, an engine that serialises and merges them,
// and a clock the test moves by hand. The real editor runs in a browser (tests/browser).

import type { ReactElement } from 'react'
import { createMemoryWorkspace } from '../../src/core/index.js'
import type { DrawingElement, DrawingFile, Rev, Workspace } from '../../src/core/index.js'
import { DrawProvider } from '../../src/react/index.js'
import type { PreviewStore } from '../../src/react/index.js'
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
}

export function fakeApi(initial: readonly DrawingElement[] = []): FakeApi {
  let elements = initial
  let appState: object = { scrollX: 0 }
  const files: Record<string, unknown> = {}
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
    updateScene(scene: { elements?: readonly DrawingElement[] }) {
      if (scene.elements !== undefined) elements = scene.elements
      emit()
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
    serializeAsJSON: (elements: readonly DrawingElement[], _appState: object, files: object) =>
      JSON.stringify(docOf(...elements.filter((element) => !element.isDeleted)), null, 2).replace(
        '"files": {}',
        `"files": ${JSON.stringify(files)}`,
      ),
    restoreElements: (elements: readonly DrawingElement[]) => elements,
    reconcileElements: reconcile,
    exportScene: async () => {
      exported += 1
      if (fail) throw new Error('no canvas')
      return new Blob(['png'])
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

export function recordingPreviews(): PreviewStore & { puts: { id: string; rev: Rev }[] } {
  const puts: { id: string; rev: Rev }[] = []
  return {
    puts,
    get: async () => undefined,
    put: async (id, rev) => void puts.push({ id, rev }),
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
  useLive(live ? api : null, { id: ID, pull: autosave.pull })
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
