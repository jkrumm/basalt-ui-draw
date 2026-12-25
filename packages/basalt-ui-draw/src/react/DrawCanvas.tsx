// The editor, opened lazily. A route that never mounts this pays nothing for it: the editor is imported by
// canvas/engine.ts alone, on the first mount.

import type { ExcalidrawImperativeAPI, ExcalidrawProps } from '@excalidraw/excalidraw/types'
import { useControl, useResolvedTokens } from 'basalt-ui'
import { EmptyState } from 'basalt-ui/page'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { DEFAULT_ASSET_PATH, loadEngine, resetEngine } from './canvas/engine.js'
import type { Engine } from './canvas/engine.js'
import { mergeCanvasProps } from './canvas/extensions.js'
import { DrawChrome } from './chrome/DrawChrome.js'
import { chromeCanvasProps } from './chrome/slots.js'
import type { DrawChromeProps } from './chrome/slots.js'
import { enterEditor } from './canvas/isolation.js'
import { createNudge } from './canvas/nudge.js'
import { applyLook, look, storesLook } from './theme/look.js'
import { displayData } from './theme/page.js'

export interface DrawCanvasProps {
  initialData?: ExcalidrawProps['initialData'] | undefined
  /** The editor's imperative API once it is ready; `null` when it unmounts. */
  onApi?: ((api: ExcalidrawImperativeAPI | null) => void) | undefined
  /** More props for the editor; `mergeCanvasProps` combines the parts' own. */
  excalidrawProps?: Partial<ExcalidrawProps> | undefined
  /** The basalt chrome: menu, toolbar, properties panel, footer and welcome screen. Absent: the editor's own. */
  chrome?: DrawChromeProps | undefined
  /** The editor's children (a menu, a welcome screen): elements of the engine's own components. */
  children?: ReactNode | undefined
  /** Where the host serves the editor's fonts; `scripts/copy-fonts.mjs` fills it. Read once: the first mount's value is the page's. */
  assetPath?: string | undefined
  className?: string | undefined
}

type Load =
  | { status: 'loading'; attempt: number }
  | { status: 'failed'; attempt: number }
  | { status: 'ready'; attempt: number; engine: Engine }

/**
 * The drawing canvas. It fills its parent and owns no scroll: give the parent a size. While the editor
 * loads it draws a skeleton of the parent's size; a failed import shows Retry.
 */
export function DrawCanvas(props: DrawCanvasProps): ReactElement {
  const {
    initialData,
    onApi,
    excalidrawProps,
    chrome,
    children,
    assetPath = DEFAULT_ASSET_PATH,
    className,
  } = props
  // Read once: the editor loads once per page and keeps the path it was given.
  const [fontsAt] = useState(assetPath)
  const [load, setLoad] = useState<Load>({ status: 'loading', attempt: 0 })
  const { attempt } = load

  useEffect(() => {
    let live = true
    let leave: (() => void) | undefined
    if (attempt > 0) resetEngine() // Retry: forget the failed import
    void (async () => {
      try {
        const engine = await loadEngine(fontsAt)
        if (!live) return
        leave = enterEditor() // before the editor renders: it saves what the editor will write
        setLoad({ status: 'ready', attempt, engine })
      } catch (error) {
        console.error('basalt-ui-draw: the editor did not load', error)
        if (live) setLoad({ status: 'failed', attempt })
      }
    })()
    return () => {
      live = false
      leave?.() // a passive cleanup: after the editor unmounted
    }
  }, [fontsAt, attempt])

  const retry = (): void => setLoad({ status: 'loading', attempt: attempt + 1 })

  return (
    <div
      data-slot="draw-canvas"
      className={`relative size-full min-h-0 overflow-hidden ${className ?? ''}`}
    >
      {load.status === 'loading' && <Skeleton height="100%" aria-busy="true" />}
      {load.status === 'failed' && (
        <EmptyState
          tier="section"
          bare
          title="The editor did not load"
          cause="The drawing editor could not be fetched."
          action={{ label: 'Retry', onClick: retry }}
        />
      )}
      {load.status === 'ready' && (
        <Editor
          engine={load.engine}
          initialData={initialData}
          onApi={onApi}
          excalidrawProps={excalidrawProps}
          chrome={chrome}
        >
          {children}
        </Editor>
      )}
    </div>
  )
}

type EditorProps = Pick<
  DrawCanvasProps,
  'initialData' | 'onApi' | 'excalidrawProps' | 'chrome' | 'children'
> & {
  engine: Engine
}

function Editor({
  engine,
  initialData,
  onApi,
  excalidrawProps,
  chrome,
  children,
}: EditorProps): ReactElement {
  const { Excalidraw } = engine
  const scheme = useResolvedTokens()?.scheme
  const [value] = useControl(look)
  const [nudge] = useState(createNudge)
  // Set once the editor loaded its file: a file stores its own current values, and the user's look wins.
  const [loaded, setLoaded] = useState<ExcalidrawImperativeAPI | null>(null)
  // The first application per editor sets the whole look, unless the file stores its own: then its colours stay.
  // A later switch of the look keeps the colours the user chose.
  const ownLook = storesLook(initialData)
  const lookedAt = useRef<ExcalidrawImperativeAPI | null>(null)
  useEffect(() => {
    if (loaded === null) return
    const whole = lookedAt.current !== loaded && !ownLook
    applyLook(loaded, value, whole ? 'all' : 'shape')
    lookedAt.current = loaded
  }, [loaded, value, ownLook])
  const props = mergeCanvasProps(
    excalidrawProps ?? {},
    chrome === undefined ? {} : chromeCanvasProps(chrome),
    {
      // a default page is handed over transparent, so the container's surface shows through it
      initialData: displayData(initialData),
      // the editor applies its own dark filter to the canvas; basalt's variables switch the chrome themselves
      ...(scheme === undefined ? {} : { theme: scheme }),
      onExcalidrawAPI: (api: ExcalidrawImperativeAPI | null) => {
        if (api === null) setLoaded(null)
        onApi?.(api)
      },
      onInitialize: (api: ExcalidrawImperativeAPI) => setLoaded(api),
    },
  )
  return (
    // no box of its own: it only hears the editor's keys
    <div
      className="contents"
      onKeyDownCapture={(event) => nudge.down(event, loaded)}
      onKeyUp={(event) => nudge.up(event, engine, loaded)}
      onBlur={() => nudge.end(engine, loaded)}
    >
      <Excalidraw {...props}>
        {chrome !== undefined && <DrawChrome engine={engine} api={loaded} {...chrome} />}
        {children}
      </Excalidraw>
    </div>
  )
}
