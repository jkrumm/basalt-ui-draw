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

/** The server's own words for a refusal, or the status. */
async function refusal(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as { detail?: unknown } | null
  const detail =
    typeof body?.detail === 'string' ? body.detail : `The server answered ${response.status}.`
  return Object.assign(new Error(detail), { status: response.status })
}

/** A call that must succeed: any other answer throws the server's refusal. */
export async function answer(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, init)
  if (!response.ok) throw await refusal(response)
  return response
}

export const sharesQuery = queryOptions({
  queryKey: ['shares'],
  queryFn: async (): Promise<Share[]> => {
    const response = await answer('/api/shares')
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
  await answer(`/api/share?id=${encodeURIComponent(drawingId)}`, { method: 'POST' })
}

export async function stopSharing(shareId: string): Promise<void> {
  await answer(`/api/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' })
}

export async function report(shareId: string, reason: string): Promise<void> {
  await answer(`/api/s/${encodeURIComponent(shareId)}/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
}
