/**
 * What deleting an account removes besides the sign-in rows. Each store of a user's data registers a purger; an
 * account is deleted only after every one has run, and never while none is registered.
 */
export type Purger = (accountId: string) => Promise<void>

const purgers: Purger[] = []

export function registerPurger(purger: Purger): void {
  purgers.push(purger)
}

export async function purgeAccount(accountId: string): Promise<void> {
  if (purgers.length === 0) throw new Error('no purger registered')
  for (const purger of purgers) await purger(accountId)
}
