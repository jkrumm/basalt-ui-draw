// The page of a drawing, as the editor is handed it. A file stores the light side: a default page is `#ffffff`, and the
// editor's dark mode turns that into #121212, far darker than the surface around it. So a default page is handed to
// the editor as `transparent` and the container shows the app's surface through it; every place that reads the scene
// back (a save, an export) maps `transparent` to the stored colour again. Display only: the file never changes.

import { BP } from 'basalt-ui/tokens'

/** What the editor is handed for a default page; the container behind it paints the surface (editor-theme.css). */
export const SURFACE_PAGE = 'transparent'

/** What a default page stores: the light side of basalt's palette, as the editor writes it. */
const STORED_PAGE: string = BP.white

/** Whether a stored page colour is the default white (any letter case) or absent: such a page takes the surface. */
export function isDefaultPage(colour: unknown): boolean {
  if (colour === undefined || colour === null) return true
  return typeof colour === 'string' && colour.trim().toLowerCase() === STORED_PAGE
}

/** The page colour the editor shows for a stored one: a default page is transparent, any other colour as stored. */
export function displayPage<T>(colour: T): T | typeof SURFACE_PAGE {
  return isDefaultPage(colour) ? SURFACE_PAGE : colour
}

/**
 * `initialData` with a default page handed over as transparent. A deferred source (a function or a promise) is
 * wrapped, so what it resolves to is mapped the same way. No data at all is a new drawing: its page is the default.
 */
export function displayData<T>(initialData: T): NonNullable<T> {
  if (typeof initialData === 'function') {
    const source = initialData as () => unknown
    return (() =>
      Promise.resolve(source()).then((data) => displayData(data))) as unknown as NonNullable<T>
  }
  if (initialData instanceof Promise) {
    return initialData.then((data: unknown) => displayData(data)) as unknown as NonNullable<T>
  }
  if (initialData !== undefined && initialData !== null && typeof initialData !== 'object') {
    return initialData as NonNullable<T>
  }
  const data = (initialData ?? {}) as { appState?: { viewBackgroundColor?: unknown } | null }
  const appState = data.appState ?? {}
  return {
    ...data,
    appState: { ...appState, viewBackgroundColor: displayPage(appState.viewBackgroundColor) },
  } as unknown as NonNullable<T>
}

/**
 * The editor's app state as a file stores it: a transparent page goes back to `stored`, the colour the file had.
 * Any other page, and the same object when there is nothing to map, is returned as it is.
 */
export function storedAppState<T extends { viewBackgroundColor?: string }>(
  appState: T,
  stored: string = STORED_PAGE,
): T {
  if (appState.viewBackgroundColor !== SURFACE_PAGE) return appState
  return { ...appState, viewBackgroundColor: stored }
}

/** The page a file opened with, as it stores it (the default when it has none): what `storedAppState` maps back to. */
export function storedPageOf(doc: {
  appState?: { viewBackgroundColor?: unknown } | undefined
}): string {
  const colour = doc.appState?.viewBackgroundColor
  return typeof colour === 'string' ? colour : STORED_PAGE
}
