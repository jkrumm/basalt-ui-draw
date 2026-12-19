/** The one Postgres pool of hosted mode, with Drizzle on it and the boot migrations. */
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { DRAW_SCHEMA } from './auth-schema.ts'

const MIGRATIONS = fileURLToPath(new URL('../../drizzle', import.meta.url))
/** Seconds a query in flight gets to end when the pool closes. */
const CLOSE_TIMEOUT_S = 5

/**
 * What of an error a log may hold: a failed query's message quotes its parameters, a session or OAuth token among
 * them, and its cause names the fault.
 */
export const withoutParameters = (error: unknown) =>
  error instanceof Error && 'params' in error ? error.cause : error

export function createDatabase(url: string, max: number) {
  // A "already exists, skipping" notice of the migrator is no log line.
  const client = postgres(url, { max, onnotice: () => {} })
  const db = drizzle(client)
  return {
    db,
    /** Applies what `drizzle/` holds; the journal is in the same schema, the only one the role owns. */
    migrate: () => migrate(db, { migrationsFolder: MIGRATIONS, migrationsSchema: DRAW_SCHEMA }),
    close: () => client.end({ timeout: CLOSE_TIMEOUT_S }),
  }
}

export type Database = ReturnType<typeof createDatabase>
