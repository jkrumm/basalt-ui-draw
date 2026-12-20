import { chromium } from 'playwright-core'
import type { Browser } from 'playwright-core'

/** The installed Chrome, headless. `close` kills it: closing Google Chrome takes ten seconds (docs/spikes/render.md, R1). */
export async function launchChrome(): Promise<Browser> {
  const server = await chromium.launchServer({ channel: 'chrome', headless: true })
  const browser = await chromium.connect(server.wsEndpoint())
  browser.close = () => server.kill()
  return browser
}
