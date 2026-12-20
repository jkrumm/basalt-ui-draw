// Whether the page is on a phone: narrower than 600 px. An iPad is wider and edits at once. basalt-ui's
// useSizeClass cannot tell the two apart: its 'compact' reaches 840 px, which holds a portrait iPad.

export { usePhone } from 'basalt-ui/page'

/** The width query of a phone, for a host that reads it itself; `usePhone` asks the same width in em. */
export const PHONE_QUERY = '(max-width: 599px)'
