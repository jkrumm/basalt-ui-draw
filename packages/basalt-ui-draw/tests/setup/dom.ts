/**
 * DOM setup for React tests: a test file imports this as its first line, so React 19 + Testing
 * Library have a real DOM. No bunfig preload registers it, so core, node and cli tests never see a DOM.
 *
 * Trimmed from basalt-ui's equivalent (`basalt-ui/tests/setup/dom.ts`) to the pieces this
 * repo actually needs; the stream/abort restoration there exists for its streaming-agent tests and
 * has no consumer here.
 *
 * 1. `GlobalRegistrator.register()` installs `window`/`document` as globals.
 * 2. `installDomShims()` adds what Base UI touches on mount and happy-dom does not ship.
 * 3. Testing Library's auto-cleanup silently NO-OPS under `bun test` — RTL checks for a GLOBAL
 *    `afterEach`, which Bun exposes only as a `bun:test` export. Wired by hand below; without it
 *    every test's DOM leaks into the next. See oven-sh/bun#7044.
 *
 * Import order matters: `@testing-library/react` reads `typeof document` at module-evaluation
 * time, and static imports hoist above `register()` — hence the dynamic import at the bottom.
 */
import { afterEach } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { WAIT_MS } from './budget'

GlobalRegistrator.register()

const { installDomShims } = await import('basalt-ui/testing')
installDomShims()

// happy-dom lays nothing out, so a windowed list (basalt-ui's `Tree`) measures 0 px and draws no
// row. Give its scroller a height, and only it (as basalt-ui's own tree test does).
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

const { cleanup, configure } = await import('@testing-library/react')

configure({ asyncUtilTimeout: WAIT_MS })

afterEach(() => {
  cleanup()
})
