#!/usr/bin/env bun
/**
 * The licences of what the package and the server install in production (D2: nothing copyleft or unlicensed), and of
 * the fonts of the editor, which the image and the web app ship.
 *
 *   bun scripts/licences.ts           write docs/licences.md and NOTICE
 *   bun scripts/licences.ts --check   fail on a licence outside the list, and when a written file is stale
 *
 * The editor ships no licence file for its fonts: `licences/fonts/<family>.txt` holds each one from upstream, and a
 * family without one, or one the editor no longer ships, fails.
 *
 * The closure is read from node_modules: `dependencies`, installed `optionalDependencies` and the peers a package
 * requires. A platform build (a package with `os` or `cpu`) is checked and left out of the table, which would
 * otherwise differ between a laptop and CI.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const PERMITTED = [
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  // A public-domain dedication like CC0: `postgres`, the server's driver.
  'Unlicense',
  // Permissive, beside MIT on `pako`, which the editor bundles.
  'Zlib',
] as const

export interface Dependency {
  readonly name: string
  readonly version: string
  /** The `license` field as written; absent when the manifest names none */
  readonly licence: string | undefined
  /** A build for one platform */
  readonly platform: boolean
}

interface Manifest {
  name?: string
  version?: string
  license?: unknown
  licenses?: unknown
  os?: unknown
  cpu?: unknown
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
}

/** OFL is a font licence: it passes for a package that is a font, and for no code. */
const isFont = (name: string): boolean => /^@fontsource(-variable)?\//.test(name)

/** Whether an SPDX expression is allowed: one side of an `OR` is enough, every side of an `AND` is needed. */
export function permitted({ licence, name }: { licence: string; name: string }): boolean {
  const expression = licence.trim().replace(/^\((.*)\)$/, '$1')
  if (expression.includes('(')) return false
  return expression.split(/\s+OR\s+/).some((side) =>
    side.split(/\s+AND\s+/).every((id) => {
      // SPDX identifiers match case-insensitively: `@pierre/*` writes `apache-2.0`.
      if (PERMITTED.some((one) => one.toLowerCase() === id.toLowerCase())) return true
      return id === 'OFL-1.1' && isFont(name)
    }),
  )
}

export const refused = (closure: readonly Dependency[]): Dependency[] =>
  closure.filter(
    ({ licence, name }) => licence === undefined || !permitted({ licence, name }),
  )

const readManifest = (dir: string): Manifest =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest

function licenceOf(manifest: Manifest): string | undefined {
  const one = (value: unknown): string | undefined => {
    if (typeof value === 'string') return value
    const type = (value as { type?: unknown } | null | undefined)?.type
    return typeof type === 'string' ? type : undefined
  }
  if (Array.isArray(manifest.licenses)) {
    const all = manifest.licenses.map(one).filter((l) => l !== undefined)
    return all.length === 0 ? undefined : all.join(' OR ')
  }
  return one(manifest.license)
}

/** The directory Node would load `name` from, seen from `from`. */
function find({ name, from }: { name: string; from: string }): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
    if (dirname(dir) === dir) return undefined
  }
}

/** Every package the roots install in production, the roots and the repo's own workspaces left out. */
export function closureOf(roots: readonly string[]): Dependency[] {
  const seen = new Set<string>()
  const found = new Map<string, Dependency>()
  const queue = roots.map((root) => realpathSync(root))
  const own = new Set(queue.map((dir) => readManifest(dir).name))

  for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
    if (seen.has(dir)) continue
    seen.add(dir)
    const manifest = readManifest(dir)
    const { name = dir, version = '0.0.0' } = manifest
    if (!own.has(name)) {
      found.set(`${name}@${version}`, {
        name,
        version,
        licence: licenceOf(manifest),
        platform: manifest.os !== undefined || manifest.cpu !== undefined,
      })
    }
    const peers = Object.keys(manifest.peerDependencies ?? {}).filter(
      (peer) => manifest.peerDependenciesMeta?.[peer]?.optional !== true,
    )
    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      const at = find({ name: dependency, from: dir })
      // A missing dependency is a licence nobody read: fail instead of passing without it.
      if (at === undefined) throw new Error(`${dependency}, asked for by ${name}, is not installed`)
      queue.push(at)
    }
    for (const dependency of [...Object.keys(manifest.optionalDependencies ?? {}), ...peers]) {
      const at = find({ name: dependency, from: dir })
      if (at !== undefined) queue.push(at)
    }
  }
  return [...found.values()]
}

/** The table of docs/licences.md: one row per name and licence, so a version bump does not change it. */
export function table(closure: readonly Dependency[]): string {
  const rows = new Set(
    closure.filter((d) => !d.platform).map((d) => `| ${d.name} | ${d.licence ?? 'none'} |`),
  )
  return [
    '# Licences of the production dependencies',
    '',
    'What `packages/basalt-ui-draw`, `apps/server` and `apps/web` (bundled into the image) install in production.',
    'Written by `bun scripts/licences.ts`,',
    'checked by `make check`; platform builds are checked and not listed. The editor and its fonts are credited in',
    '[NOTICE](../NOTICE).',
    '',
    '| Package | Licence |',
    '|-|-|',
    ...[...rows].sort(),
    '',
  ].join('\n')
}

const NOTICE_HEAD = `basalt-ui-draw
Copyright 2026 Johannes Krumm

Licensed under the Apache License, Version 2.0 (see LICENSE).

This product is built on Excalidraw (https://github.com/excalidraw/excalidraw),
MIT License, Copyright (c) 2020 Excalidraw.

The editor's fonts, each under its own licence:
`

/** NOTICE: the credits, then every font family's licence text. Throws when the two sets of families differ. */
export function notice({
  families,
  texts,
}: {
  families: readonly string[]
  texts: ReadonlyMap<string, string>
}): string {
  const missing = families.filter((family) => !texts.has(family))
  if (missing.length > 0) throw new Error(`no licence text for the font ${missing.join(', ')}`)
  const gone = [...texts.keys()].filter((family) => !families.includes(family))
  if (gone.length > 0) throw new Error(`the editor no longer ships the font ${gone.join(', ')}`)
  const sections = families
    .toSorted()
    .map((family) => `\n${'='.repeat(72)}\n${family}\n${'='.repeat(72)}\n\n${texts.get(family)}`)
  return NOTICE_HEAD + sections.join('')
}

function fontNotice(root: string): string {
  const editor = find({
    name: '@excalidraw/excalidraw',
    from: realpathSync(join(root, 'packages/basalt-ui-draw')),
  })
  if (editor === undefined) throw new Error('@excalidraw/excalidraw is not installed')
  const vendored = join(root, 'licences/fonts')
  return notice({
    families: readdirSync(join(editor, 'dist/prod/fonts')),
    texts: new Map(
      readdirSync(vendored).map((file) => [
        file.replace(/\.txt$/, ''),
        readFileSync(join(vendored, file), 'utf8'),
      ]),
    ),
  })
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..')
  // apps/web: its dependencies, the editor's among them, ship bundled in the image and the export page.
  const closure = closureOf(
    ['packages/basalt-ui-draw', 'apps/server', 'apps/web'].map((dir) => join(root, dir)),
  )
  const bad = refused(closure)
  for (const d of bad) {
    console.error(`licences: ${d.name}@${d.version} is ${d.licence ?? 'unlicensed'}`)
  }
  if (bad.length > 0) process.exit(1)
  const written = {
    'docs/licences.md': table(closure),
    NOTICE: fontNotice(root),
  }
  for (const [name, text] of Object.entries(written)) {
    const file = join(root, name)
    if (!process.argv.includes('--check')) writeFileSync(file, text)
    else if (!existsSync(file) || readFileSync(file, 'utf8') !== text) {
      console.error(`licences: ${name} is stale: run bun scripts/licences.ts`)
      process.exit(1)
    }
  }
}
