import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closureOf, notice, permitted, refused, table } from '../scripts/licences.ts'

const root = mkdtempSync(join(tmpdir(), 'draw-licences-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const install = (at: string, manifest: Record<string, unknown>): void => {
  mkdirSync(join(root, at), { recursive: true })
  writeFileSync(join(root, at, 'package.json'), JSON.stringify(manifest))
}

install('app', {
  name: 'app',
  dependencies: { fine: '1', gpl: '1', lgpl: '1', bare: '1' },
  devDependencies: { tool: '1' },
  peerDependencies: { absent: '1' },
  peerDependenciesMeta: { absent: { optional: true } },
})
install('node_modules/fine', { name: 'fine', version: '1.0.0', license: '(MIT OR GPL-3.0)' })
install('node_modules/gpl', { name: 'gpl', version: '1.0.0', license: 'GPL-3.0' })
install('node_modules/lgpl', { name: 'lgpl', version: '1.0.0', license: 'LGPL-3.0' })
install('node_modules/bare', { name: 'bare', version: '1.0.0' })

describe('licences', () => {
  test('a GPL, an LGPL and an unlicensed package each fail', () => {
    const bad = refused(closureOf([join(root, 'app')])).map((d) => d.name)
    expect(bad.sort()).toEqual(['bare', 'gpl', 'lgpl'])
  })

  test('OFL-1.1 passes for a font package alone', () => {
    expect(permitted({ licence: 'OFL-1.1', name: '@fontsource/nunito' })).toBe(true)
    expect(permitted({ licence: 'OFL-1.1', name: 'code' })).toBe(false)
  })

  test('both sides of an AND are needed', () => {
    expect(permitted({ licence: 'MIT AND GPL-3.0', name: 'x' })).toBe(false)
    expect(permitted({ licence: 'MIT AND ISC', name: 'x' })).toBe(true)
    expect(permitted({ licence: 'apache-2.0', name: 'x' })).toBe(true)
  })

  test('a shipped font without a licence text fails, and so does a text for a font that is gone', () => {
    const texts = new Map([['Virgil', 'OFL']])
    expect(() => notice({ families: ['Virgil', 'Nunito'], texts })).toThrow('Nunito')
    expect(() => notice({ families: [], texts })).toThrow('Virgil')
    expect(notice({ families: ['Virgil'], texts })).toContain('OFL')
  })

  test('a platform build is left out of the table', () => {
    const text = table([{ name: 'bin', version: '1.0.0', licence: 'MIT', platform: true }])
    expect(text).not.toContain('| bin |')
  })

  test('a dependency that is not installed throws', () => {
    install('broken', { name: 'broken', dependencies: { nowhere: '1' } })
    expect(() => closureOf([join(root, 'broken')])).toThrow('nowhere')
  })
})
