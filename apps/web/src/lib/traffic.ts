/**
 * What the public instance tells its visit counter. A drawing's id and a share link's secret sit in the path, and a
 * query or hash can hold a drawing or folder name, so `beforeSend` cuts them before a request leaves the page.
 * `vite.config.ts` adds the tracker to a build that names a website id; `main.tsx` sets this function on `window`.
 */

/** The global the tracker's `data-before-send` names. */
export const BEFORE_SEND = 'drawBeforeSend'

/** Only resolves a relative URL; it never appears in a result. */
const BASE = 'https://draw.invalid'

/** `null` for a malformed escape: a path that cannot be read is not sent. */
const decoded = (path: string): string | null => {
  try {
    return decodeURIComponent(path)
  } catch {
    return null
  }
}

/** `/d/<id>` as `/d`, `/s/<id>` as `/s`, no query and no hash; relative stays relative. */
export function cutUrl(value: string): string {
  if (value === '') return ''
  let url: URL
  try {
    url = new URL(value, BASE)
  } catch {
    return ''
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
  const readable = decoded(url.pathname)
  if (readable === null) return ''
  const first = readable
    .split('/')
    .find((segment) => segment !== '')
    ?.toLowerCase()
  const path = first === 'd' || first === 's' ? `/${first}` : url.pathname
  return url.origin === BASE ? path : url.origin + path
}

type Payload = Record<string, unknown>

/** The tracker's payload with both URLs cut and one fixed title: a title may come to hold a drawing's name. */
export function beforeSend(_type: string, payload: Payload): Payload {
  const { url, referrer } = payload
  return {
    ...payload,
    ...(typeof url === 'string' && { url: cutUrl(url) }),
    ...(typeof referrer === 'string' && { referrer: cutUrl(referrer) }),
    title: 'Draw',
  }
}
