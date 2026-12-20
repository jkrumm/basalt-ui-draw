/** The signed-in account's own routes: what it keeps and its access tokens. */
import { queryOptions } from '@tanstack/react-query'
import { refusal } from './share'

export type Usage = {
  drawings: number
  bytes: number
  limits: { drawings: number; bytes: number; drawingBytes: number }
}

export type Scope = 'read' | 'write'

export type Token = {
  id: string
  name: string
  prefix: string
  scope: Scope
  createdAt: string
  lastUsedAt: string | null
}

async function answer(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, init)
  if (!response.ok) throw await refusal(response)
  return response
}

export const usageQuery = queryOptions({
  queryKey: ['account', 'usage'],
  queryFn: async () => (await (await answer('/api/account/usage')).json()) as Usage,
  staleTime: 0,
})

export const tokensQuery = queryOptions({
  queryKey: ['account', 'tokens'],
  queryFn: async () =>
    ((await (await answer('/api/account/tokens')).json()) as { tokens: Token[] }).tokens,
  staleTime: 0,
})

/** The token's secret, answered this once. */
export async function createToken(input: { name: string; scope: Scope }): Promise<string> {
  const response = await answer('/api/account/tokens', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return ((await response.json()) as { token: string }).token
}

export async function revokeToken(id: string): Promise<void> {
  await answer(`/api/account/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
