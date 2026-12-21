// What a host knows of each drawing (`DrawProvider details`): read once per id and rev in a session, the answer
// kept in the session. A read that fails, or finds nothing, counts as not there and is asked again on the next
// tick of the listing's clock, as a preview is.

import { useEffect, useReducer, useRef } from 'react'
import type { DrawingEntry, DrawingId } from '../../core/index.js'
import { useDraw } from '../draw-context.js'
import type { DrawingDetails } from '../draw-context.js'

/** The details of each drawing the listing holds, as far as they are read; the rev before stays until the new one is there. */
export function useDetails(
  drawings: readonly DrawingEntry[] | undefined,
  now: number,
): (id: DrawingId) => DrawingDetails | undefined {
  const { details, session } = useDraw()
  const [, changed] = useReducer((n: number) => n + 1, 0)
  const asking = useRef(new Set<string>())
  const newest = useRef(new Map<DrawingId, DrawingEntry['rev']>())

  useEffect(() => {
    if (details === undefined) return
    for (const { id, rev } of drawings ?? []) {
      const key = `${id}\u0000${rev}`
      if (session.details.get(id)?.rev === rev || asking.current.has(key)) continue
      asking.current.add(key)
      newest.current.set(id, rev)
      void (async () => {
        try {
          const next = await details.get(id, rev)
          if (next === undefined || newest.current.get(id) !== rev) return
          session.details.set(id, { rev, details: next })
          changed()
        } catch {
          // details that cannot be read are details that are not there
        } finally {
          asking.current.delete(key)
        }
      })()
    }
    // `now` asks again for details a save had not stored yet
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the clock is the retry
  }, [details, session, drawings, now])

  return (id) => session.details.get(id)?.details
}
