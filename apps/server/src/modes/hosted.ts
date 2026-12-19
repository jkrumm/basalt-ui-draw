/** Hosted mode: accounts and a shared store. A later step of the plan replaces the body. */
import type { Mode } from './local.ts'

export async function bootHosted(): Promise<Mode> {
  throw new Error('hosted mode needs the auth and store rows (draw-app-auth, draw-app-store)')
}
