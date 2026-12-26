// What the server tests share: the origin and secret of the app under test, a signed-in user and a drawing.
import type { DrawingFile } from 'basalt-ui-draw/core'
import { makeSignature } from 'better-auth/crypto'
import type { createAuth } from '../src/auth/service.ts'

export const ORIGIN = 'https://draw.example.com'
export const SECRET = 'test-secret-of-enough-length-0123456789'

/** What `createUser` is told about where a user comes from; only a `validateUserInfo` option would read it. */
export const FROM_GITHUB = { method: 'oauth', oauth: { providerId: 'github' } } as const

/** A user with a GitHub account and a session, made through Better Auth's own adapter, and its cookie. */
export async function signIn(auth: ReturnType<typeof createAuth>, login: string) {
  const context = await auth.$context
  const user = await context.internalAdapter.createUser(
    { name: login, email: `${login}@example.com`, githubLogin: login },
    FROM_GITHUB,
  )
  await context.internalAdapter.createAccount({
    userId: user.id,
    providerId: 'github',
    accountId: `github-${login}`,
  })
  const session = await context.internalAdapter.createSession(user.id)
  const value = `${session.token}.${await makeSignature(session.token, SECRET)}`
  const cookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(value)}`
  return { id: user.id, token: session.token, cookie }
}

/** A drawing of one text element. Its nonce is the text's length. */
export function drawing(text: string): DrawingFile {
  return {
    type: 'excalidraw',
    version: 2,
    elements: [
      {
        id: 'a',
        type: 'text',
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        version: 1,
        versionNonce: text.length,
        isDeleted: false,
        text,
      },
    ],
  }
}
