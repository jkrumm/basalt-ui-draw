import { chromium } from 'playwright-core'
import type { Browser } from 'playwright-core'

/** The path of Playwright's headless shell. `chromium.executablePath()` names the full Chromium, which nothing installs. */
export async function shellPath(): Promise<string> {
  const server = await chromium.launchServer({ headless: true })
  const path = server.process().spawnfile
  await server.kill()
  return path
}

/** Playwright's headless shell. `close` kills it: closing Google Chrome takes ten seconds (docs/spikes/render.md, R1). */
export async function launchChrome(): Promise<Browser> {
  const server = await chromium.launchServer({ headless: true })
  const browser = await chromium.connect(server.wsEndpoint())
  browser.close = () => server.kill()
  return browser
}
