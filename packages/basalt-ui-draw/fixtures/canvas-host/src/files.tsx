import { ToastHost } from 'basalt-ui/page'
import { useRef, useState } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { mergeCanvasProps } from '../../../src/react/canvas/extensions.ts'
import { DrawCanvas } from '../../../src/react/DrawCanvas.tsx'
import { ExportDialog, ExportMenuItem } from '../../../src/react/files/ExportDialog.tsx'
import { SizeLabel, useDrawingSize } from '../../../src/react/files/SizeLabel.tsx'
import { useDropImport } from '../../../src/react/files/use-drop-import.ts'
import { useImageCap } from '../../../src/react/files/use-image-cap.ts'

// A canvas with every files part, as a host composes them. `?plain` leaves the drop import out: the control that
// shows the editor's own drop does load a file into the open scene.

const imported: { name: string; elements: number }[] = []
Object.assign(window, { imported })

const plain = new URLSearchParams(location.search).has('plain')

// oxlint-disable-next-line import/no-default-export -- React.lazy loads a default export
export default function Files() {
  const host = useRef<HTMLDivElement>(null)
  const nowhere = useRef<HTMLDivElement>(null)
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const [exporting, setExporting] = useState(false)
  const cap = useImageCap(api)
  const bytes = useDrawingSize(api)
  useDropImport(plain ? nowhere : host, {
    api,
    onImport: (doc, name) => void imported.push({ name, elements: doc.elements.length }),
  })
  return (
    <>
      <div ref={host} className="fixed inset-0">
        <DrawCanvas
          excalidrawProps={mergeCanvasProps(cap, {
            onInitialize: (next) => {
              setApi(next)
              Object.assign(window, { canvasApi: next })
            },
          })}
          chrome={{
            menuExtra: <ExportMenuItem onSelect={() => setExporting(true)} />,
            footerExtra: <SizeLabel bytes={bytes} />,
          }}
        />
      </div>
      <ExportDialog
        open={exporting}
        onOpenChange={setExporting}
        api={api}
        name="notes/plan.excalidraw"
      />
      <ToastHost />
    </>
  )
}
