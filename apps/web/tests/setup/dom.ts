/**
 * DOM setup for the app's React tests: a test file imports this as its first line and calls `unregisterDom()` in
 * its `afterAll`. `bun test` runs every test file of the repo in one process and the app's files come before the
 * package's browser tests, which drive a real browser and break under happy-dom's replaced globals (`fetch`, `WebSocket`);
 * so the DOM lives for one file only. The package's own React tests register theirs on import.
 *
 * Trimmed from `packages/basalt-ui-draw/tests/setup/dom.ts`.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { unstable_IdlePriority, unstable_scheduleCallback } from 'scheduler'
import { WAIT_MS } from '../../../../packages/basalt-ui-draw/tests/setup/budget'

/** Registers the DOM; a test file that runs after another one unregistered it calls this again. */
export function registerDom(): void {
  if (GlobalRegistrator.isRegistered) return
  GlobalRegistrator.register()

  shimDom()
}

function shimDom(): void {
  installDomShims()

  // happy-dom lays nothing out, so a windowed list (basalt-ui's `Tree`) measures 0 px and draws no row: give its
  // scroller a height, and only it.
  for (const prop of ['offsetHeight', 'clientHeight'] as const) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop)
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get(this: HTMLElement): number {
        if (this.dataset['slot'] === 'virtual-list') return 10_000
        return (original?.get?.call(this) as number | undefined) ?? 0
      },
    })
  }
}

// the package's React tests register on import and keep the DOM, so this file may find one
const fresh = !GlobalRegistrator.isRegistered
if (fresh) GlobalRegistrator.register()
// after the registration: the module may read `window` when it is evaluated
const { installDomShims } = await import('basalt-ui/testing')
if (fresh) shimDom()

const { cleanup, configure } = await import('@testing-library/react')

configure({ asyncUtilTimeout: WAIT_MS })

/** Gives the process its own globals back. */
export async function unregisterDom(): Promise<void> {
  cleanup()
  // React's scheduler may still hold what a commit outside act queued (the ones inside `waitFor`), and that work
  // reads `window`. An idle task runs after every other one, however many slices they take.
  await new Promise<void>((done) => {
    unstable_scheduleCallback(unstable_IdlePriority, () => done())
  })
  await GlobalRegistrator.unregister()
  // React's act environment flag is the one global the registration leaves behind
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
}
