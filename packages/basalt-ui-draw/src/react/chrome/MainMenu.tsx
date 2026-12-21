// The editor's main menu, cut down to what this tool keeps: find, the shape library, help, reset, the page colour, the look
// and the two actions that give the open drawing a look. Files,
// export, the command palette, the scheme and collaboration are the app's or other parts'.

import { useControl } from 'basalt-ui'
import { Library, Pencil, Ruler } from 'lucide-react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ReactElement, ReactNode } from 'react'
import type { Engine } from '../canvas/engine.js'
import { look, restyleScene } from '../theme/look.js'
import { useViewMode } from './state.js'

export interface DrawMainMenuProps {
  engine: Engine
  api: ExcalidrawImperativeAPI | null
  menuExtra?: ReactNode | undefined
}

/**
 * Empties the scene as one undo step: the engine's own clear confirms first and cannot be undone. The scene is
 * left with no element at all (not deleted ones), which is what shows the welcome screen again.
 */
export function resetDrawing(
  api: Pick<ExcalidrawImperativeAPI, 'updateScene'>,
  engine: Pick<Engine, 'CaptureUpdateAction'>,
): void {
  api.updateScene({
    elements: [],
    appState: { selectedElementIds: {}, showWelcomeScreen: true },
    captureUpdate: engine.CaptureUpdateAction.IMMEDIATELY,
  })
}

export function DrawMainMenu({ engine, api, menuExtra }: DrawMainMenuProps): ReactElement {
  const { MainMenu } = engine
  const [value] = useControl(look)
  const handDrawn = value === 'hand-drawn'
  // a read-only drawing offers nothing that changes it
  const viewMode = useViewMode(api)
  return (
    <MainMenu>
      {!viewMode && (
        <>
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.Item
            icon={<Library />}
            onSelect={() => api?.toggleSidebar({ name: 'default', tab: 'library', force: true })}
          >
            Shape library
          </MainMenu.Item>
        </>
      )}
      <MainMenu.DefaultItems.Help />
      {!viewMode && (
        <MainMenu.Item onSelect={() => api !== null && resetDrawing(api, engine)}>
          Reset the drawing
        </MainMenu.Item>
      )}
      {!viewMode && (
        <>
          <MainMenu.Item
            icon={<Ruler />}
            onSelect={() => api !== null && restyleScene(api, engine, 'clean')}
          >
            Apply clean look to this drawing
          </MainMenu.Item>
          <MainMenu.Item
            icon={<Pencil />}
            onSelect={() => api !== null && restyleScene(api, engine, 'hand-drawn')}
          >
            Apply hand-drawn look to this drawing
          </MainMenu.Item>
        </>
      )}
      <MainMenu.DefaultItems.ChangeCanvasBackground />
      <MainMenu.Separator />
      <MainMenu.Item
        selected={handDrawn}
        onSelect={() => look.set(handDrawn ? 'clean' : 'hand-drawn')}
      >
        Look: clean or hand-drawn
      </MainMenu.Item>
      {menuExtra}
    </MainMenu>
  )
}
