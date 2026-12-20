/**
 * DOM setup for the app's React tests: a test file imports this as its first line and calls `unregisterDom()` in
 * its `afterAll`. `bun test` runs every test file of the repo in one process and the app's files come before the
 * package's browser tests, which drive a real browser and break under happy-dom's replaced globals (`fetch`, `WebSocket`);
 * so the DOM lives for one file only. The package's own React tests register theirs on import.
 *
 * Trimmed from `packages/basalt-ui-draw/tests/setup/dom.ts`: happy-dom ships no `ResizeObserver`, `matchMedia` or
 * `document.fonts`, which basalt-ui's shell and Base UI touch on mount.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { unstable_IdlePriority, unstable_scheduleCallback } from 'scheduler'
import { WAIT_MS } from '../../../../packages/basalt-ui-draw/tests/setup/budget'

/** Registers the DOM; a test file that runs after another one unregistered it calls this again. */
export function registerDom(): void {
  if (GlobalRegistrator.isRegistered) return
  GlobalRegistrator.register()

  if (typeof window.ResizeObserver === 'undefined') {
    class ResizeObserverShim {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    window.ResizeObserver = ResizeObserverShim as unknown as typeof ResizeObserver
  }

  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList
  }

  if (typeof document.fonts === 'undefined') {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { addEventListener: () => {}, removeEventListener: () => {} },
    })
  }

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

registerDom()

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
