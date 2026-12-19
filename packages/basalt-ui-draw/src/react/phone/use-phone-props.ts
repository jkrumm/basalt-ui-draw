// On a phone a drawing opens in view mode, so a swipe or a pinch cannot draw or move anything, and the person asks
// to edit. View mode is also the one way to take the editor's toolbar and properties panel off the screen.

import { createElement, useState } from 'react'
import type { ReactElement } from 'react'
import type { DrawingId } from '../../core/index.js'
import type { CanvasProps } from '../canvas/extensions.js'
import { EditToggle } from './EditToggle.js'
import { usePhone } from './use-phone.js'

export interface PhoneProps {
  /** For `mergeCanvasProps`; empty on a screen that is no phone. */
  canvas: CanvasProps
  /** The Edit or Done button, to render as a child of `DrawCanvas`; `null` on a screen that is no phone. */
  toggle: ReactElement | null
}

/** Editing belongs to one drawing: another `id` opens in view mode again. */
export function usePhoneProps(id: DrawingId): PhoneProps {
  const phone = usePhone()
  const [state, setState] = useState({ id, editing: false })
  if (state.id !== id) setState({ id, editing: false })
  const editing = state.id === id && state.editing
  if (!phone) return { canvas: {}, toggle: null }
  return {
    canvas: { viewModeEnabled: !editing },
    toggle: createElement(EditToggle, {
      editing,
      onToggle: () => setState({ id, editing: !editing }),
    }),
  }
}
