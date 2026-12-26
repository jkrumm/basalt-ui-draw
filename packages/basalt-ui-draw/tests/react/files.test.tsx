import '../setup/dom'
import { afterEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { ToastHost } from 'basalt-ui/page'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useRef } from 'react'
import type { ReactElement } from 'react'
import type { DrawingFile } from '../../src/core/index.js'
import {
  drawingBytes,
  ExportDialog,
  exportName,
  renderExport,
  SizeLabel,
  useDropImport,
  watchImageCap,
} from '../../src/react/index.js'
import type {
  DropImportOptions,
  ExportApi,
  ExportEngine,
  ExportSettings,
  ImageCapApi,
  SizeApi,
} from '../../src/react/index.js'

const fixture = (name: string): string =>
  readFileSync(join(import.meta.dir, '../fixtures', name), 'utf8')

function Host(options: DropImportOptions & { seen: (type: string) => void }): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  useDropImport(ref, options)
  return (
    <div ref={ref}>
      {/* the editor's place: it must not see a claimed drop */}
      <div data-testid="editor" onDrop={() => options.seen('drop')} />
    </div>
  )
}

/** Drops files on the editor inside the host; `false` when the drop was claimed. */
function drop(...files: File[]): boolean {
  const target = within(document.body).getByTestId('editor')
  return fireEvent.drop(target, { dataTransfer: { files, types: ['Files'] } })
}

function host(over: Partial<DropImportOptions> = {}) {
  const imported: { doc: DrawingFile; name: string }[] = []
  const seen: string[] = []
  const updateLibrary = mock(async () => [])
  render(
    <Host
      api={{ updateLibrary } as unknown as ExcalidrawImperativeAPI}
      onImport={(doc, name) => void imported.push({ doc, name })}
      seen={(type) => seen.push(type)}
      {...over}
    />,
  )
  return { imported, seen, updateLibrary }
}

afterEach(() => {
  cleanup()
})

describe('useDropImport', () => {
  test('an Obsidian file is converted and imported once, and the editor never sees it', async () => {
    const { imported, seen } = host()
    const claimed = !drop(new File([fixture('plain.excalidraw.md')], 'Plan.excalidraw.md'))
    expect(claimed).toBe(true)
    await waitFor(() => expect(imported).toHaveLength(1))
    expect(imported[0]!.name).toBe('Plan')
    expect(imported[0]!.doc.elements).toHaveLength(4)
    expect(seen).toEqual([])
  })

  test('a .excalidraw file is imported under its name', async () => {
    const { imported, seen } = host()
    drop(new File([fixture('flow.excalidraw')], 'flow.excalidraw'))
    await waitFor(() => expect(imported.map((i) => i.name)).toEqual(['flow']))
    expect(seen).toEqual([])
  })

  test('a library file goes to the editor library, merged', async () => {
    const { imported, updateLibrary, seen } = host()
    const file = new File(['{}'], 'shapes.excalidrawlib')
    drop(file)
    await waitFor(() => expect(updateLibrary).toHaveBeenCalledTimes(1))
    expect(updateLibrary).toHaveBeenCalledWith({ libraryItems: file, merge: true })
    expect(imported).toEqual([])
    expect(seen).toEqual([])
  })

  test('an image passes through to the editor', () => {
    const { imported, seen } = host()
    expect(drop(new File(['x'], 'photo.png', { type: 'image/png' }))).toBe(true)
    expect(seen).toEqual(['drop'])
    expect(imported).toEqual([])
  })

  test('a broken drawing is still claimed, so it cannot replace the open scene', async () => {
    render(<ToastHost />)
    const { imported, seen } = host()
    expect(drop(new File(['not json'], 'broken.excalidraw'))).toBe(false)
    const body = within(document.body)
    expect(
      (await body.findAllByText(/Could not import broken\.excalidraw/)).length,
    ).toBeGreaterThan(0)
    expect(seen).toEqual([])
    expect(imported).toEqual([])
  })
})

describe('drawingBytes', () => {
  const file = { id: 'f', mimeType: 'image/png', dataURL: `data:,${'a'.repeat(5000)}`, created: 1 }
  const bytesOf = (...elements: object[]): number =>
    drawingBytes({
      getSceneElementsIncludingDeleted: () => elements,
      getFiles: () => ({ f: file }),
    } as unknown as SizeApi)
  const image = { id: 'i', type: 'image', fileId: 'f', isDeleted: false }

  test('counts a deleted element, which a save writes, but not the file only it used', () => {
    expect(bytesOf({ ...image, isDeleted: true })).toBeGreaterThan(bytesOf())
    expect(bytesOf({ ...image, isDeleted: true })).toBeLessThan(5000)
    expect(bytesOf(image)).toBeGreaterThan(5000)
  })
})

describe('SizeLabel', () => {
  const MB = 1024 * 1024
  const toneAt = (bytes: number): string | null => {
    const view = render(<SizeLabel bytes={bytes} />)
    const label = view.container.querySelector('[data-slot="draw-size"]')!
    const tone = label.getAttribute('data-tone')
    view.unmount()
    return tone
  }

  test('the text names the size and the limit', () => {
    const view = render(<SizeLabel bytes={1.2 * MB} />)
    expect(view.container.textContent).toBe('Drawing 1.2 MB of 5 MB')
  })

  test('warns from 80 % and errors from 100 %', () => {
    expect(toneAt(1.2 * MB)).toBe('neutral')
    expect(toneAt(4.2 * MB)).toBe('warn')
    expect(toneAt(5.1 * MB)).toBe('bad')
  })
})

interface FakeElement {
  id: string
  type: string
  fileId: string
  version: number
  versionNonce: number
  isDeleted: boolean
}

interface FakeFile {
  id: string
  mimeType: string
  dataURL: string
  created: number
}

function capApi() {
  let elements: FakeElement[] = []
  const files: Record<string, FakeFile> = {}
  const listeners = new Set<(e: unknown, s: unknown, f: unknown) => void>()
  const emit = (): void => {
    for (const listener of listeners) listener(elements, {}, files)
  }
  const api = {
    onChange(listener: (e: unknown, s: unknown, f: unknown) => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSceneElementsIncludingDeleted: () => elements,
    addFiles(added: FakeFile[]) {
      for (const file of added) files[file.id] = file
    },
    updateScene(scene: { elements: FakeElement[] }) {
      elements = scene.elements
      emit()
    },
  } as unknown as ImageCapApi
  return {
    api,
    files,
    elements: () => elements,
    paste(id: string, created: number) {
      files[id] = { id, mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA', created }
      elements = [
        {
          id: `el-${id}`,
          type: 'image',
          fileId: id,
          version: 1,
          versionNonce: 1,
          isDeleted: false,
        },
      ]
      emit()
    },
  }
}

describe('watchImageCap', () => {
  const options = {
    bytes: (count: number) => `${count} B`,
    engine: async () => ({ CaptureUpdateAction: { NEVER: 'NEVER' } as never }),
    decode: async () => ({
      width: 3200,
      height: 1600,
      encode: async () => new Blob(['small'], { type: 'image/png' }),
      close: () => {},
    }),
  }

  test('a large pasted image becomes a new file, and its element points at it with a bumped version', async () => {
    const editor = capApi()
    const stop = watchImageCap(editor.api, options)
    editor.paste('big', Date.now())
    await waitFor(() => expect(editor.elements()[0]!.fileId).not.toBe('big'))
    const [element] = editor.elements()
    expect(element!.version).toBe(2)
    expect(element!.versionNonce).not.toBe(1)
    expect(editor.files[element!.fileId]!.dataURL).toBe(`data:image/png;base64,${btoa('small')}`)
    expect(Object.keys(editor.files)).toHaveLength(2)
    stop()
  })

  test('a file the drawing was opened with stays as it is', async () => {
    const editor = capApi()
    const stop = watchImageCap(editor.api, options)
    editor.paste('old', Date.now() - 60_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(editor.elements()[0]!.fileId).toBe('old')
    stop()
  })
})

const exportApi = {
  getSceneElements: () => [],
  getAppState: () => ({}),
  getFiles: () => ({}),
} as unknown as ExportApi

function exportEngine() {
  const calls: { type: string; config: Record<string, unknown> }[] = []
  const engine = {
    exportScene: async (options: { type: string; config: Record<string, unknown> }) => {
      calls.push(options)
      return new Blob(['png'], { type: 'image/png' })
    },
    serializeAsJSON: () => '{"type":"excalidraw"}',
  } as unknown as ExportEngine
  return { engine, calls }
}

describe('export', () => {
  const settings: ExportSettings = { format: 'png', scale: 2, background: true, embedScene: true }

  test('the file is named from the drawing', () => {
    expect(exportName('notes/plan.excalidraw', 'png')).toBe('plan.png')
    expect(exportName('Plan.excalidraw.md', 'excalidraw')).toBe('Plan.excalidraw')
    expect(exportName('', 'svg')).toBe('drawing.svg')
  })

  test('a picture is light, with the chosen scale, scene and background', async () => {
    const { engine, calls } = exportEngine()
    const prepared = mock(async () => {})
    await renderExport({ api: exportApi, engine, prepare: prepared }, settings)
    await renderExport({ api: exportApi, engine }, { ...settings, background: false })
    expect(prepared).toHaveBeenCalledTimes(1)
    expect(calls[0]!.config).toEqual({ scale: 2, theme: 'light', embedScene: true })
    expect(calls[1]!.config['canvasBackgroundColor']).toBe(false)
  })

  test('a default page is shown transparent and exported with its stored white', async () => {
    const seen: unknown[] = []
    const engine = {
      exportScene: async (options: { data: { appState: unknown } }) => {
        seen.push(options.data.appState)
        return new Blob(['png'])
      },
    } as unknown as ExportEngine
    const api = {
      ...exportApi,
      getAppState: () => ({ viewBackgroundColor: 'transparent' }),
    } as unknown as ExportApi
    await renderExport({ api, engine }, settings)
    expect(seen).toMatchObject([{ viewBackgroundColor: '#ffffff' }])
  })

  test('a .excalidraw export is the drawing itself', async () => {
    const { engine, calls } = exportEngine()
    const blob = await renderExport(
      { api: exportApi, engine },
      { ...settings, format: 'excalidraw' },
    )
    expect(await blob.text()).toBe('{"type":"excalidraw"}')
    expect(calls).toEqual([])
  })

  test('the dialog offers the formats, a download and a copy', async () => {
    render(<ExportDialog open onOpenChange={() => {}} api={exportApi} name="plan" />)
    const dialog = within(document.body)
    expect(await dialog.findByRole('button', { name: 'Download' })).not.toBeNull()
    expect(dialog.getByRole('button', { name: 'Copy PNG' })).not.toBeNull()
    expect(dialog.getByRole('button', { name: '.excalidraw' })).not.toBeNull()
  })
})
