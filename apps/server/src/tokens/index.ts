/**
 * The account's own tokens under `/api/account/tokens`. The guard lets a session in here and never a token, so a token
 * cannot make another.
 */
import { Problem } from 'basalt-server/elysia'
import { Elysia, problem, status, t } from 'elysia'
import { userOf } from '../auth/guard.ts'
import { MAX_TOKENS } from './service.ts'
import type { TokenService } from './service.ts'

const Scope = t.Union([t.Literal('read'), t.Literal('write')])

const NewToken = t.Object({ name: t.String({ minLength: 1, maxLength: 60 }), scope: Scope })

const CreatedToken = t.Object({
  id: t.String(),
  name: t.String(),
  scope: Scope,
  prefix: t.String(),
  token: t.String(),
})

const TokenList = t.Object({
  tokens: t.Array(
    t.Object({
      id: t.String(),
      name: t.String(),
      prefix: t.String(),
      scope: Scope,
      createdAt: t.String(),
      lastUsedAt: t.Union([t.String(), t.Null()]),
    }),
  ),
})

const REFUSALS = { 401: Problem, 403: Problem } as const
const tags = ['tokens']

function accountOf(request: Request): string {
  const user = userOf(request)
  // The guard answered every request without a user.
  if (!user) throw new Error('the token routes are not behind the session guard')
  return user.id
}

export function tokenRoutes(tokens: TokenService) {
  return new Elysia()
    .get(
      '/api/account/tokens',
      {
        detail: { tags, summary: 'The access tokens that are not revoked' },
        response: { 200: TokenList, ...REFUSALS },
      },
      async ({ request }) => ({ tokens: await tokens.list(accountOf(request)) }),
    )
    .post(
      '/api/account/tokens',
      {
        detail: { tags, summary: 'Make an access token; its secret is answered once' },
        body: NewToken,
        response: { 201: CreatedToken, 409: Problem, 422: Problem, ...REFUSALS },
      },
      async ({ request, body }) => {
        const made = await tokens.create(accountOf(request), body)
        if (made !== null) return status(201, made)
        return problem(409, {
          type: 'token_limit',
          title: 'Conflict',
          detail: `An account keeps at most ${MAX_TOKENS} tokens: revoke one first.`,
        })
      },
    )
    .delete(
      '/api/account/tokens/:id',
      {
        detail: { tags, summary: 'Revoke an access token' },
        params: t.Object({ id: t.String({ format: 'uuid' }) }),
        response: {
          204: t.Void({ description: 'No content' }),
          404: Problem,
          422: Problem,
          ...REFUSALS,
        },
      },
      async ({ request, params }) => {
        if (await tokens.revoke(accountOf(request), params.id)) return status(204, undefined)
        return problem(404, {
          type: 'not_found',
          title: 'Not Found',
          detail: 'This account has no such token.',
        })
      },
    )
}
