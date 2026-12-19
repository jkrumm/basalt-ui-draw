import { treaty } from '@elysia/eden'
import type { App } from './app.js'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
function assertType<_T extends true>(): void {}

const api = treaty<App>('http://localhost')

type Data<R extends Promise<{ data: unknown; error: unknown }>> = NonNullable<Awaited<R>['data']>
type ErrorValue<R extends Promise<{ data: unknown; error: unknown }>> = NonNullable<Awaited<R>['error']>

const list = () => api.api.drawings.get()
assertType<Equal<Data<ReturnType<typeof list>>, { drawings: { id: string; rev: string }[] }>>()

const put = () => api.api.drawing.put({ doc: {} }, { query: { id: 'a', base: '1' } })
assertType<Equal<Data<ReturnType<typeof put>>, { rev: string }>>()
// The 409 answer is in the error channel of the client: its value carries the conflict body.
type PutError = ErrorValue<ReturnType<typeof put>>
assertType<Equal<Extract<PutError, { status: 409 }>['value'], { rev: string; conflict: true }>>()

// @ts-expect-error a body without doc is refused
export const refused = () => api.api.drawing.put({}, { query: { id: 'a', base: '1' } })
