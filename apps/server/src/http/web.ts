/** Every other GET: a file of the web build, or its `index.html` so the client's router takes the path. */
import { problemResponse } from 'basalt-server/elysia'
import { Elysia } from 'elysia'
import { stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

const IMMUTABLE = 'public, max-age=31536000, immutable'

const notFound = (detail: string) =>
  problemResponse({ status: 404, type: 'not_found', title: 'Not Found', detail })

/** The file of `root` a URL path names, or `null`: never one outside `root`. */
async function fileOf(root: string, pathname: string): Promise<string | null> {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const path = resolve(root, `.${decoded}`)
  if (!path.startsWith(root + sep) || path.includes('\0')) return null
  const info = await stat(path).catch(() => null)
  return info?.isFile() ? path : null
}

export function webRoutes(webDir: string) {
  const root = resolve(webDir)
  const index = resolve(root, 'index.html')
  const serve = async (path: string, cache: string | null) =>
    new Response(Bun.file(path), cache === null ? {} : { headers: { 'cache-control': cache } })

  const handle = async ({ request }: { request: Request }) => {
    const { pathname } = new URL(request.url)
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return notFound('No route serves this request.')
    }
    const found = await fileOf(root, pathname)
    if (found !== null && found !== index) {
      return serve(found, found.startsWith(resolve(root, 'assets') + sep) ? IMMUTABLE : null)
    }
    if (!(await Bun.file(index).exists())) return notFound('This server holds no web build.')
    return serve(index, 'no-cache')
  }

  return new Elysia()
    .get('/', { detail: { hide: true } }, handle)
    .get('/*', { detail: { hide: true } }, handle)
}
