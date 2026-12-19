// E1: measure the deployed Worker with Chrome. Run: bun measure.ts <deployed address>
// Prints one JSON line per measure and the verdict; nothing here names an address.
import { chromium } from 'playwright-core'

const address = process.argv[2]
if (address === undefined) throw new Error('usage: bun measure.ts <deployed address>')

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
})
const context = await browser.newContext()
const page = await context.newPage()
await page.goto(address)
const host = new URL(address).hostname

// (a) cookie
const login = await page.evaluate(async () => (await fetch('/api/login', { method: 'POST' })).status)
const me = await page.evaluate(async () => {
  const response = await fetch('/api/me')
  return { status: response.status, body: await response.text() }
})
const sid = (await context.cookies()).find((cookie) => cookie.name === 'sid')
const meSid = me.status === 200 ? (JSON.parse(me.body) as { sid: string }).sid : undefined
const cookie = {
  loginStatus: login,
  meStatus: me.status,
  meSidEqualsCookie: sid !== undefined && meSid === sid.value,
  domain: sid?.domain,
  domainIsWorkerHost: sid?.domain === host,
  sameSite: sid?.sameSite,
  httpOnly: sid?.httpOnly,
  secure: sid?.secure,
}
const cookieOk =
  cookie.loginStatus === 204 &&
  cookie.meStatus === 200 &&
  cookie.meSidEqualsCookie &&
  cookie.domainIsWorkerHost &&
  cookie.sameSite === 'Lax' &&
  cookie.httpOnly === true &&
  cookie.secure === true

// (b) client IP
const workerIp = await page.evaluate(async () => (await (await fetch('/__ip')).text()).trim())
const seen = await page.evaluate(async () => (await (await fetch('/api/ip')).json()) as Record<string, string | null>)
const isPublic = (ip: string): boolean =>
  ip !== '' &&
  !/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(ip) &&
  !/^(::1$|fc|fd|fe80)/i.test(ip)
const ip = {
  workerIpIsPublic: isPublic(workerIp),
  originXClientIp: seen['x-client-ip'] ?? null,
  equal: seen['x-client-ip'] === workerIp,
  originCfConnectingIpEqualsWorkerIp: seen['cf-connecting-ip'] === workerIp,
  originXForwardedForPresent: seen['x-forwarded-for'] !== null,
}
const ipOk = ip.equal && ip.workerIpIsPublic

// (c) stream
const stream = await page.evaluate(async () => {
  const started = performance.now()
  const response = await fetch('/api/events')
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const arrivals: number[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const count = (decoder.decode(value, { stream: true }).match(/data:/g) ?? []).length
    const now = performance.now() - started
    for (let i = 0; i < count; i += 1) arrivals.push(now)
  }
  return { status: response.status, contentType: response.headers.get('content-type'), arrivals }
})
const gaps = stream.arrivals.slice(1).map((at, i) => Math.round(at - stream.arrivals[i]!))
const apart = gaps.filter((gap) => gap >= 700).length
const firstMs = Math.round(stream.arrivals[0] ?? Number.POSITIVE_INFINITY)
// 10 events have 9 gaps; the row's "8 of 10 events 700 ms or more apart" is read as 8 of the 9 gaps.
const streamOk = stream.arrivals.length === 10 && firstMs <= 3000 && apart >= 8
const events = { status: stream.status, contentType: stream.contentType, count: stream.arrivals.length, firstMs, gaps, apart }

await browser.close()

console.log(JSON.stringify({ cookie, cookieOk }))
console.log(JSON.stringify({ ip, ipOk }))
console.log(JSON.stringify({ events, streamOk }))
console.log(cookieOk && ipOk && streamOk ? 'all three' : `any fails: ${[!cookieOk && '(a) cookie', !ipOk && '(b) ip', !streamOk && '(c) stream'].filter(Boolean).join(', ')}`)
