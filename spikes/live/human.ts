// L1: 100 human writes (real pointer drags in Chrome) strictly alternating with 100 agent writes, 200 in all.
// The agent write i-1 is issued while the human's stroke i is still in progress (pointer down), after the
// human's save i-1 and before its own save i, so the order of writes is human, agent, human, agent...
// Run: bun human.ts. Starts the server and Chrome, stops both at the end, prints one JSON verdict.
import { chromium } from 'playwright-core'
import { step, newAgentState } from './agent.ts'
import { startServer } from './server.ts'

const server = await startServer()
const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
})
type Element = { id: string; x: number; isDeleted: boolean }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(server.url)
  await page.waitForFunction(() => '__api' in window)
  await page.mouse.click(700, 850)

  const fileElements = async () =>
    ((await (await fetch(`${server.url}/file`)).json()) as { elements: Element[] }).elements
  const sceneIds = () =>
    page.evaluate(() =>
      (window as unknown as { __api: { getSceneElementsIncludingDeleted: () => Element[] } }).__api
        .getSceneElementsIncludingDeleted()
        .filter((element) => element.id.startsWith('agent-') === false)
        .map((element) => element.id),
    )

  const humanIds: string[] = []
  const agent = newAgentState()
  const count = 100

  for (let i = 0; i < count; i += 1) {
    const x = 260 + (i % 10) * 70
    const y = 100 + Math.floor(i / 10) * 70
    const before = new Set(await sceneIds())
    await page.keyboard.press('r')
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 15, y + 10, { steps: 3 })
    // The agent's previous write lands while this stroke is in progress.
    if (i > 0) await step(server.url, i - 1, humanIds, agent)
    await page.mouse.move(x + 40, y + 30, { steps: 3 })
    await page.mouse.up()
    // The human's save: its new id appears in the file.
    const id = await (async () => {
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        const fresh = (await sceneIds()).find((candidate) => !before.has(candidate))
        if (fresh !== undefined && (await fileElements()).some((element) => element.id === fresh)) return fresh
        await sleep(20)
      }
      throw new Error(`human write ${i} never reached the file`)
    })()
    humanIds.push(id)
  }
  await step(server.url, count - 1, humanIds, agent)

  await sleep(2000)

  const file = await fileElements()
  const scene = await page.evaluate(() =>
    (window as unknown as { __api: { getSceneElements: () => Element[] } }).__api
      .getSceneElements()
      .map(({ id, x }) => ({ id, x })),
  )
  const stats = await page.evaluate(() => (window as unknown as { __stats: unknown }).__stats)
  const sceneById = new Map(scene.map((element) => [element.id, element]))
  const fileById = new Map(file.filter((element) => !element.isDeleted).map((element) => [element.id, element]))
  const ids = [...humanIds.map((id) => ({ id, side: 'human' })), ...agent.added.map((id) => ({ id, side: 'agent' }))]
  const missingScene = ids.filter(({ id }) => !sceneById.has(id))
  const missingFile = ids.filter(({ id }) => !fileById.has(id))
  const wrongMove = [...agent.moved].flatMap(([id, expected]) => {
    const inScene = sceneById.get(id)?.x
    const inFile = fileById.get(id)?.x
    return inScene === expected.x && inFile === expected.x ? [] : [{ id, expected: expected.x, inScene, inFile }]
  })
  const result = {
    ids: ids.length,
    humanIds: humanIds.length,
    agentIds: agent.added.length,
    moved: agent.moved.size,
    missingFromCanvas: missingScene,
    missingFromFile: missingFile,
    wrongMove,
    server: server.stats(),
    page: stats,
    pageErrors: errors,
    pass: ids.length === 150 && missingScene.length === 0 && missingFile.length === 0 && wrongMove.length === 0,
  }
  // oxlint-disable-next-line no-console
  console.log(JSON.stringify(result, null, 2))
  process.exitCode = result.pass ? 0 : 1
} finally {
  await browser.close()
  server.stop()
}
