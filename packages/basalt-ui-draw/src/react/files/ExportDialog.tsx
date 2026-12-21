// The export of the open drawing as a PNG, an SVG or a .excalidraw file. The pictures run the export transforms (a
// note card becomes its title card); the .excalidraw file is the drawing as it is, so that opening it again loses
// nothing. A scene embedded in a picture holds what the picture shows.

import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExportSceneData } from '@excalidraw/excalidraw/scene/export'
import { notify, useControl } from 'basalt-ui'
import { FormField, useLocalControl } from 'basalt-ui/controls'
import { Button } from 'basalt-ui/ui/button'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { Segmented } from 'basalt-ui/ui/segmented'
import { Switch } from 'basalt-ui/ui/switch'
import { Copy, Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { loadEngine } from '../canvas/engine.js'
import type { Engine } from '../canvas/engine.js'
import { runExportTransforms } from '../canvas/extensions.js'
import { storedAppState } from '../theme/page.js'
import type { ExportScene } from '../canvas/extensions.js'

export type ExportFormat = 'png' | 'svg' | 'excalidraw'

export interface ExportSettings {
  format: ExportFormat
  scale: number
  background: boolean
  embedScene: boolean
}

export type ExportApi = Pick<
  ExcalidrawImperativeAPI,
  'getSceneElements' | 'getAppState' | 'getFiles'
>

export type ExportEngine = Pick<Engine, 'exportScene' | 'serializeAsJSON'>

/** What an export reads of the editor. */
export interface ExportSource {
  api: ExportApi
  /** Awaited before the export transforms run, e.g. the note card export's `prepare`. */
  prepare?: ((elements: readonly ExcalidrawElement[]) => Promise<void>) | undefined
  engine: ExportEngine
}

/** The drawing's file name, without folders and without its extension, plus the format's. */
export function exportName(name: string, format: ExportFormat): string {
  const base = name.slice(name.lastIndexOf('/') + 1).replace(/\.excalidraw(\.md)?$/i, '')
  return `${base === '' ? 'drawing' : base}.${format}`
}

function sceneOf(api: ExportApi): ExportScene {
  return {
    elements: api.getSceneElements(),
    // a default page is shown transparent; an export has its own background setting over the stored colour
    appState: storedAppState(api.getAppState()),
    files: api.getFiles(),
  }
}

/** The file an export with these settings writes. */
export async function renderExport(source: ExportSource, settings: ExportSettings): Promise<Blob> {
  const { api, engine, prepare } = source
  const { format, scale, background, embedScene } = settings
  if (format === 'excalidraw') {
    const { elements, appState, files } = sceneOf(api)
    const text = engine.serializeAsJSON(
      elements,
      appState as AppState,
      files as BinaryFiles,
      'local',
    )
    return new Blob([text], { type: 'application/vnd.excalidraw+json' })
  }
  await prepare?.(api.getSceneElements())
  const { elements, appState, files } = runExportTransforms(sceneOf(api))
  const data = {
    elements: elements as ExportSceneData['elements'],
    appState: appState as NonNullable<ExportSceneData['appState']>,
    files,
  }
  const config = {
    scale,
    theme: 'light' as const,
    embedScene,
    ...(background ? {} : { canvasBackgroundColor: false as const }),
  }
  if (format === 'png') return engine.exportScene({ type: 'png', data, config })
  const svg = await engine.exportScene({ type: 'svg', data, config })
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' })
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // the browser reads the URL after the click returns
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const FORMATS = [
  { value: 'png', label: 'PNG' },
  { value: 'svg', label: 'SVG' },
  { value: 'excalidraw', label: '.excalidraw' },
] as const satisfies readonly { value: ExportFormat; label: string }[]

const SCALES = [
  { value: '1', label: '1x' },
  { value: '2', label: '2x' },
  { value: '3', label: '3x' },
] as const

export interface ExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The editor's API; with `null` there is nothing to export yet. */
  api: ExportApi | null
  /** The drawing's name or id: the downloaded file is named from it. */
  name: string
  prepare?: ExportSource['prepare']
  /** The editor module's functions the export uses; the loaded editor by default. */
  engine?: ExportEngine | undefined
}

export function ExportDialog(props: ExportDialogProps): ReactElement {
  const { open, onOpenChange } = props
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Export the drawing" size="sm">
        {open && <ExportForm {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function ExportForm(props: ExportDialogProps): ReactElement {
  const { api, name, prepare, engine, onOpenChange } = props
  const formatControl = useLocalControl<ExportFormat>('png')
  const scaleControl = useLocalControl<(typeof SCALES)[number]['value']>('1')
  const backgroundControl = useLocalControl(true)
  const embedControl = useLocalControl(true)
  const [format] = useControl(formatControl)
  const [scale] = useControl(scaleControl)
  const [background] = useControl(backgroundControl)
  const [embedScene] = useControl(embedControl)
  const [busy, setBusy] = useState(false)

  const settings: ExportSettings = { format, scale: Number(scale), background, embedScene }

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      notify('error', {
        message: `Could not export: ${error instanceof Error ? error.message : String(error)}`,
      })
    } finally {
      setBusy(false)
    }
  }

  const render = async (as: ExportSettings, from: ExportApi): Promise<Blob> =>
    renderExport({ api: from, prepare, engine: engine ?? (await loadEngine()) }, as)

  const save = (from: ExportApi): Promise<void> =>
    run(async () => {
      download(await render(settings, from), exportName(name, format))
      onOpenChange(false)
    })

  const copy = (from: ExportApi): Promise<void> =>
    run(async () => {
      // the clipboard takes the promise while the click still counts as a user gesture
      const png = render({ ...settings, format: 'png' }, from)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      notify('success', { message: 'PNG copied to the clipboard' })
    })

  return (
    <div className="flex flex-col gap-4">
      <FormField label="Format" control={formatControl}>
        {(bind) => (
          <Segmented
            aria-label="Format"
            options={FORMATS}
            value={bind.value}
            onValueChange={bind.onValueChange}
          />
        )}
      </FormField>
      {format !== 'excalidraw' && (
        <>
          <FormField label="Scale" control={scaleControl}>
            {(bind) => (
              <Segmented
                aria-label="Scale"
                options={SCALES}
                value={bind.value}
                onValueChange={bind.onValueChange}
              />
            )}
          </FormField>
          <FormField label="Background" control={backgroundControl} layout="row">
            {(bind) => <Switch {...bind} />}
          </FormField>
          <FormField label="Embed the scene" control={embedControl} layout="row">
            {(bind) => <Switch {...bind} />}
          </FormField>
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="secondary"
          disabled={api === null || busy}
          onClick={() => api !== null && void copy(api)}
        >
          <Copy />
          Copy PNG
        </Button>
        <Button
          variant="primary"
          disabled={api === null || busy}
          onClick={() => api !== null && void save(api)}
        >
          <Download />
          Download
        </Button>
      </div>
    </div>
  )
}

export interface ExportMenuItemProps {
  /** Opens the host's `ExportDialog`, which it renders outside the menu: the menu unmounts when it closes. */
  onSelect: () => void
}

/** The export entry of the editor's main menu, for chrome's `menuExtra`. */
export function ExportMenuItem({ onSelect }: ExportMenuItemProps): ReactElement | null {
  const [engine, setEngine] = useState<Engine | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const loaded = await loadEngine()
      if (live) setEngine(loaded)
    })()
    return () => {
      live = false
    }
  }, [])
  if (engine === null) return null
  const { MainMenu } = engine
  return (
    <MainMenu.Item icon={<Download />} onSelect={onSelect}>
      Export
    </MainMenu.Item>
  )
}
