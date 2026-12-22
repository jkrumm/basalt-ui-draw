// The previews of a workspace, kept in the state folder as `previews/<scene>.png` or `previews/<scene>.svg` (format 2: `<scene>.f2.png|svg`). The key
// is the scene hash alone: a move or a rename keeps the picture, and two drawings of the same scene share one. The
// newest `keep` files stay; an old preview is cheap to make again, so nothing tracks which drawing owns which.

import { randomBytes } from 'node:crypto'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { PREVIEW_TYPES, assertDrawingId } from '../core/index.js'
import type { Preview, PreviewFormat, PreviewStore, PreviewType } from '../core/index.js'

export interface FsPreviewStoreOptions {
  /** The state folder of the workspace; see `resolveStateDir`. */
  stateDir: string
  /** Previews kept; defaults to 1000. */
  keep?: number
}

const DEFAULT_KEEP = 1000
const SCENE_RE = /^[0-9a-f]{14}$/
const FILE_RE = /^([0-9a-f]{14})(\.f2)?\.(png|svg)$/

const EXTENSION: Record<PreviewType, 'png' | 'svg'> = { 'image/png': 'png', 'image/svg+xml': 'svg' }
const TYPE: Record<'png' | 'svg', PreviewType> = { png: 'image/png', svg: 'image/svg+xml' }

/** Every name a scene's preview can have. A scene keeps one of them. */
const VARIANTS = ([2, 1] as const).flatMap((format) =>
  (['png', 'svg'] as const).map((extension) => ({ format, extension })),
)

function fileName(scene: string, format: PreviewFormat, extension: 'png' | 'svg'): string {
  return `${scene}${format === 2 ? '.f2' : ''}.${extension}`
}

function code(error: unknown): unknown {
  return (error as { code?: unknown }).code
}

function isMissing(error: unknown): boolean {
  return code(error) === 'ENOENT' || code(error) === 'ENOTDIR'
}

export function createFsPreviewStore(options: FsPreviewStoreOptions): PreviewStore {
  const keep = options.keep ?? DEFAULT_KEEP
  if (!Number.isInteger(keep) || keep < 1)
    throw new RangeError('keep is a whole number of at least 1')
  const dir = join(options.stateDir, 'previews')

  const get = async (id: string, scene: string): Promise<Preview | null> => {
    assertDrawingId(id)
    if (!SCENE_RE.test(scene)) return null
    for (const { format, extension } of VARIANTS) {
      try {
        const bytes = await readFile(join(dir, fileName(scene, format, extension)))
        return {
          type: TYPE[extension],
          bytes: Uint8Array.from(bytes),
          ...(format === 2 && { format }),
        }
      } catch (error) {
        if (!isMissing(error)) throw error
      }
    }
    return null
  }

  /** Deletes the oldest previews beyond `keep`, never the one just written. */
  const prune = async (latest: string): Promise<void> => {
    const found: { name: string; at: number }[] = []
    for (const name of await readdir(dir)) {
      if (!FILE_RE.test(name)) continue
      try {
        const info = await stat(join(dir, name))
        if (info.isFile()) found.push({ name, at: info.mtimeMs })
      } catch (error) {
        if (!isMissing(error)) throw error
      }
    }
    const newest = found.toSorted(
      (a, b) => b.at - a.at || Number(b.name === latest) - Number(a.name === latest),
    )
    const kept = newest.slice(0, keep)
    if (!kept.some((entry) => entry.name === latest))
      kept.splice(keep - 1, 1, { name: latest, at: 0 })
    const names = new Set(kept.map((entry) => entry.name))
    await Promise.all(
      found
        .filter((entry) => !names.has(entry.name))
        .map((entry) => rm(join(dir, entry.name), { force: true })),
    )
  }

  const put = async (
    id: string,
    scene: string,
    type: PreviewType,
    bytes: Uint8Array,
    format: PreviewFormat = 1,
  ): Promise<void> => {
    assertDrawingId(id)
    if (!SCENE_RE.test(scene)) throw new TypeError(`${JSON.stringify(scene)} is not a scene hash`)
    if (!PREVIEW_TYPES.includes(type))
      throw new TypeError(`${JSON.stringify(type)} is not a preview type`)
    await mkdir(dir, { recursive: true })
    const extension = EXTENSION[type]
    const name = fileName(scene, format, extension)
    const temp = join(dir, `.${name}.${randomBytes(6).toString('hex')}.tmp`)
    try {
      const handle = await open(temp, 'wx')
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temp, join(dir, name))
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
    // One scene has one picture: another name's file would otherwise win or lose by lookup order.
    await Promise.all(
      VARIANTS.map((variant) => fileName(scene, variant.format, variant.extension))
        .filter((other) => other !== name)
        .map((other) => rm(join(dir, other), { force: true })),
    )
    await prune(name)
  }

  return { get, put }
}
