import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const pkg = join(root, 'packages/basalt-ui-draw')
const readme = readFileSync(join(root, 'README.md'), 'utf8')

const fences = (language: string): string[] =>
  [...readme.matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map(
    (match) => match[1] ?? '',
  )

describe('README', () => {
  test('is at most 150 lines', () => {
    expect(readme.trimEnd().split('\n').length).toBeLessThanOrEqual(150)
  })

  test('the ts and tsx blocks type-check against the package', async () => {
    const snippets = [...fences('ts'), ...fences('tsx')]
    expect(snippets.length).toBeGreaterThan(0)
    // Inside the package, so react and the editor resolve as they do for its own sources.
    const dir = mkdtempSync(join(pkg, '.readme-'))
    try {
      const files = snippets.map((code, i) => {
        const file = `snippet-${i}.tsx`
        writeFileSync(join(dir, file), code)
        return file
      })
      writeFileSync(join(dir, 'css.d.ts'), "declare module '*.css'\n")
      writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
          extends: '../tsconfig.json',
          compilerOptions: {
            noEmit: true,
            emitDeclarationOnly: false,
            declaration: false,
            declarationMap: false,
            rootDir: '..',
            paths: {
              'basalt-ui-draw': ['../src/index.ts'],
              'basalt-ui-draw/styles.css': ['../src/react/styles.css'],
              'basalt-ui-draw/*': ['../src/*/index.ts'],
            },
          },
          include: [],
          files: [...files, 'css.d.ts'],
        }),
      )
      const tsc = Bun.spawn([join(root, 'node_modules/.bin/tsc'), '-p', dir], { stdout: 'pipe' })
      const output = await new Response(tsc.stdout).text()
      expect(output).toBe('')
      expect(await tsc.exited).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  test('shows the CLI usage the package prints', async () => {
    const cli = Bun.spawn(['bun', join(pkg, 'src/cli/index.ts'), '--help'], { stdout: 'pipe' })
    const usage = await new Response(cli.stdout).text()
    expect(fences('text')[0]).toBe(usage.trimEnd() + '\n')
  })
})
