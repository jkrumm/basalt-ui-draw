// Whether the page is on a phone: narrower than 600 px. An iPad is wider and edits at once. basalt-ui's
// useSizeClass cannot tell the two apart: its 'compact' reaches 840 px, which holds a portrait iPad.

import { useSyncExternalStore } from 'react'

export const PHONE_QUERY = '(max-width: 599px)'

function subscribe(change: () => void): () => void {
  // oxlint-disable-next-line basalt/viewport-keyed -- an input default, not a layout; no shipped read below 600 px, upstream:issue_8483
  const media = window.matchMedia(PHONE_QUERY)
  media.addEventListener('change', change)
  return () => media.removeEventListener('change', change)
}

// oxlint-disable-next-line basalt/viewport-keyed -- the same read as above, upstream:issue_8483
const read = (): boolean => window.matchMedia(PHONE_QUERY).matches

/** `false` on the server, where there is no screen to ask. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, read, () => false)
}
