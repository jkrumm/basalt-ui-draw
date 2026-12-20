import { inferAdditionalFields } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'

/** Better Auth on this origin; only a hosted instance answers it. */
export const authClient = createAuthClient({
  baseURL: window.location.origin,
  plugins: [inferAdditionalFields({ user: { githubLogin: { type: 'string' } } })],
})
