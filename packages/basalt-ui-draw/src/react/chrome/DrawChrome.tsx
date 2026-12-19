// The chrome around the canvas: the main menu, the toolbar, the properties panel, the footer and the welcome screen.
// It renders as a child of the editor, so the engine's own menu, footer and welcome screen are the ones replaced.

import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ReactElement } from 'react'
import type { Engine } from '../canvas/engine.js'
import { applyStyle } from './apply.js'
import type { StylePatch } from './apply.js'
import { DrawMainMenu } from './MainMenu.js'
import { PropertiesPanel } from './PropertiesPanel.js'
import type { DrawChromeProps } from './slots.js'
import { useChromeState, useViewMode } from './state.js'
import { Toolbar } from './Toolbar.js'
import { DrawWelcomeScreen } from './WelcomeScreen.js'

/** The tools that draw a shape: their style is what the next shape gets, so the panel shows with nothing selected. */
const SHAPE_TOOLS = new Set([
  'rectangle',
  'diamond',
  'ellipse',
  'arrow',
  'line',
  'freedraw',
  'text',
])

export interface DrawChromeHostProps extends DrawChromeProps {
  engine: Engine
  /** `null` until the editor has loaded: the menu and welcome screen show, the toolbar and panel wait. */
  api: ExcalidrawImperativeAPI | null
}

export function DrawChrome({
  engine,
  api,
  menuExtra,
  footerExtra,
}: DrawChromeHostProps): ReactElement {
  const { DefaultSidebar, Footer } = engine
  const viewMode = useViewMode(api)
  return (
    <>
      <DrawMainMenu engine={engine} api={api} menuExtra={menuExtra} />
      {footerExtra !== undefined && <Footer>{footerExtra}</Footer>}
      <DrawWelcomeScreen engine={engine} />
      {/* the engine leaves its sidebar out with its default UI: the library and the search live there. A drawing
          that is read gets none, because its library tab inserts shapes in view mode too */}
      {!viewMode && <DefaultSidebar />}
      {api !== null && <Tools engine={engine} api={api} />}
    </>
  )
}

function Tools({
  engine,
  api,
}: {
  engine: Engine
  api: ExcalidrawImperativeAPI
}): ReactElement | null {
  const state = useChromeState(api)
  const change = (patch: StylePatch): void => applyStyle(api, engine, patch)
  if (state.viewMode) return null
  return (
    <div
      data-slot="draw-chrome"
      data-draw="tools"
      className="pointer-events-none absolute inset-0 z-3 flex flex-col items-center gap-4 p-4"
    >
      <div className="pointer-events-auto max-w-full">
        <Toolbar api={api} active={state.tool} />
      </div>
      {(state.selected > 0 || SHAPE_TOOLS.has(state.tool)) && (
        <div className="self-start">
          <PropertiesPanel state={state} onChange={change} />
        </div>
      )}
    </div>
  )
}
