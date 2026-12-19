// What a host adds to the chrome. The parts after this one (files, library, notecard, save) fill these slots
// through the host; the chrome imports none of them.

import { Fragment, createElement } from 'react'
import type { ReactNode } from 'react'
import type { CanvasProps } from '../canvas/extensions.js'

export interface DrawChromeProps {
  /** More items at the end of the main menu: elements of the engine's own `MainMenu` (`Item`, `Separator`, `Group`). */
  menuExtra?: ReactNode | undefined
  /** The top-right corner, beside nothing else: the chrome adds nothing of its own there. */
  topRightExtra?: ReactNode | undefined
  /** The centre of the footer, beside the engine's own zoom control. */
  footerExtra?: ReactNode | undefined
}

/**
 * The editor props the chrome needs, for `mergeCanvasProps`: the engine's own toolbar, properties panel and menus
 * off (the chrome draws its own), its zoom control kept, and the top-right corner holding the host's slot only.
 */
export function chromeCanvasProps(chrome: DrawChromeProps): CanvasProps {
  return {
    ui: { enabled: { zoom: true } },
    renderTopRightUI: () =>
      chrome.topRightExtra === undefined
        ? null
        : createElement(Fragment, null, chrome.topRightExtra),
  }
}
