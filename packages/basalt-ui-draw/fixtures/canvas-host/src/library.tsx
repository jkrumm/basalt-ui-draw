import type { ExcalidrawProps } from '@excalidraw/excalidraw/types'
import { useState } from 'react'
import { createMemoryWorkspace } from '../../../src/core/index.ts'
import type { DrawingFile } from '../../../src/core/index.ts'
import { mergeCanvasProps } from '../../../src/react/canvas/extensions.ts'
import { DrawCanvas } from '../../../src/react/DrawCanvas.tsx'
import { DrawProvider } from '../../../src/react/DrawProvider.tsx'
import { SettingsDialog, SettingsMenuItem } from '../../../src/react/library/SettingsDialog.tsx'
import { TemplateMenu } from '../../../src/react/library/TemplateMenu.tsx'
import { useDrawSettings } from '../../../src/react/library/use-draw-settings.ts'
import { useLibrary } from '../../../src/react/library/use-library.ts'

// The library, the settings and the templates the way a host composes them.

const workspace = createMemoryWorkspace()

const exposeApi = (api: unknown): void => {
  Object.assign(window, { canvasApi: api })
}

function Editor() {
  const [picked, setPicked] = useState<{ name: string; doc: DrawingFile } | null>(null)
  const library = useLibrary()
  const settings = useDrawSettings()
  return (
    <div className="fixed inset-0 flex flex-col">
      <header className="flex justify-end p-2">
        <TemplateMenu onPick={(doc, name) => setPicked({ doc, name })} />
      </header>
      <div className="min-h-0 flex-1">
        <DrawCanvas
          key={picked?.name ?? 'empty'}
          {...(picked !== null && {
            initialData: picked.doc as unknown as ExcalidrawProps['initialData'],
          })}
          excalidrawProps={mergeCanvasProps(library, settings.canvas)}
          chrome={{ menuExtra: <SettingsMenuItem /> }}
          onApi={exposeApi}
        />
      </div>
      <SettingsDialog />
    </div>
  )
}

// oxlint-disable-next-line import/no-default-export -- React.lazy loads a default export
export default function Library() {
  return (
    <DrawProvider workspace={workspace}>
      <Editor />
    </DrawProvider>
  )
}
