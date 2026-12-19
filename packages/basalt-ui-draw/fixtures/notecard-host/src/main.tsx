import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DrawCanvas } from '../../../src/react/DrawCanvas.tsx'
import { loadEngine } from '../../../src/react/canvas/engine.ts'
import { runExportTransforms } from '../../../src/react/canvas/extensions.ts'
import { insertNoteCard, noteCardProps } from '../../../src/react/notecard/embed.ts'
import { paintTitleCard, registerNoteCardExport } from '../../../src/react/notecard/export.ts'
import type { TitleCard } from '../../../src/react/notecard/export.ts'
import type { NoteHost } from '../../../src/react/NoteCard.tsx'
import './styles.css'

const opened: string[] = []
const host: NoteHost = {
  resolve: async (id) =>
    id === 'hello'
      ? { title: 'Hello', markdown: '# Hello\n\n- one\n- two\n- three', href: '/notes/hello' }
      : undefined,
  search: async () => [{ id: 'hello', title: 'Hello' }],
  open: (id) => void opened.push(id),
}

const params = new URLSearchParams(location.search)
const plain = params.has('plain') // the same scene, drawn without the note card's props
const props = plain ? {} : noteCardProps(host)
const exporter = plain ? undefined : registerNoteCardExport(host)

const YOUTUBE = 'https://www.youtube.com/embed/dQw4w9WgXcQ'

async function scene() {
  const engine = await loadEngine()
  return {
    elements: engine.convertToExcalidrawElements([
      {
        type: 'embeddable',
        x: 0,
        y: 0,
        width: 320,
        height: 220,
        link: 'note:hello',
        customData: { noteId: 'hello' },
      },
      { type: 'embeddable', x: 400, y: 0, width: 320, height: 220, link: YOUTUBE },
    ] as never),
    scrollToContent: true,
  }
}

let api: Record<string, (...args: never[]) => unknown> | null = null

Object.assign(window, {
  notecard: {
    opened,
    ready: false,
    async exportSvg(): Promise<string> {
      const engine = await loadEngine()
      const elements = (api!['getSceneElements'] as () => never[])()
      await exporter?.prepare(elements)
      const exported = runExportTransforms({
        elements,
        appState: {},
        files: (api!['getFiles'] as () => never)(),
      })
      const svg = await engine.exportScene({ data: exported as never, type: 'svg' })
      return svg.outerHTML
    },
    async insert(noteId: string): Promise<void> {
      insertNoteCard({ api: api as never, noteId, engine: await loadEngine() })
    },
    paint: (card: TitleCard): string => paintTitleCard(card),
    elements: (): unknown[] => (api!['getSceneElements'] as () => unknown[])(),
  },
})

function Host() {
  const [initial] = useState(scene)
  return (
    <div className="fixed inset-0">
      <DrawCanvas
        initialData={initial}
        excalidrawProps={props}
        onApi={(next) => {
          api = next as never
          if (next) (window as unknown as { notecard: { ready: boolean } }).notecard.ready = true
        }}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Host />
  </StrictMode>,
)
