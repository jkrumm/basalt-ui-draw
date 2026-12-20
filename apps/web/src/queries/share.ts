/**
 * The calls of publishing. The app's own drawings live in this browser; these are the only requests it makes, and
 * without a server behind `/api` they answer 404, so nothing of publishing shows.
 */
import { queryOptions } from '@tanstack/react-query'
import { parseDrawing } from 'basalt-ui-draw/core'
import type { DrawingId } from 'basalt-ui-draw/core'

export type Share = {
  id: string
  drawingId: DrawingId
  url: string
  createdAt: string
  updatedAt: string
}

const isJson = (response: Response) =>
  response.headers.get('content-type')?.includes('application/json') === true

/** The server's own words for a refusal, or the status. */
export async function refusal(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as { detail?: unknown } | null
  const detail =
    typeof body?.detail === 'string' ? body.detail : `The server answered ${response.status}.`
  return Object.assign(new Error(detail), { status: response.status })
}

/** Whether someone is signed in: only then is there anything to publish from. */
export const signedInQuery = queryOptions({
  queryKey: ['signed-in'],
  // A dev server answers every unknown path with the page, hence the content type.
  queryFn: async () => {
    try {
      const response = await fetch('/api/me')
      return response.ok && isJson(response)
    } catch {
      return false
    }
  },
  staleTime: 5 * 60_000,
  retry: false,
})

export const sharesQuery = queryOptions({
  queryKey: ['shares'],
  queryFn: async (): Promise<Share[]> => {
    const response = await fetch('/api/shares')
    if (!response.ok) throw await refusal(response)
    return ((await response.json()) as { shares: Share[] }).shares
  },
  staleTime: 0,
})

/** The drawing behind a link; `null` when the link is not available. */
export const snapshotQuery = (id: string) =>
  queryOptions({
    queryKey: ['snapshot', id],
    queryFn: async () => {
      const response = await fetch(`/api/s/${encodeURIComponent(id)}`)
      if (response.status === 404) return null
      if (!response.ok) throw await refusal(response)
      const parsed = parseDrawing(await response.text())
      if (!parsed.ok) throw new Error('The published drawing does not parse.')
      const title = decodeURIComponent(response.headers.get('x-draw-title') ?? '')
      return { title, scene: { ...parsed.doc, scrollToContent: true } }
    },
    staleTime: Number.POSITIVE_INFINITY,
  })

export async function publish(drawingId: DrawingId): Promise<void> {
  const response = await fetch(`/api/share?id=${encodeURIComponent(drawingId)}`, { method: 'POST' })
  if (!response.ok) throw await refusal(response)
}

export async function stopSharing(shareId: string): Promise<void> {
  const response = await fetch(`/api/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' })
  if (!response.ok) throw await refusal(response)
}

export async function report(shareId: string, reason: string): Promise<void> {
  const response = await fetch(`/api/s/${encodeURIComponent(shareId)}/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (!response.ok) throw await refusal(response)
}
