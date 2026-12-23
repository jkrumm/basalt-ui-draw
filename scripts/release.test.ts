import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { stampReadme } from './readme-release'

const README = '# x\n\n```sh\ndocker run --rm ghcr.io/jkrumm/basalt-ui-draw:0.1.0\n```\n'

describe('stampReadme', () => {
  test('sets the image version', () => {
    expect(stampReadme(README, '0.4.1')).toContain('ghcr.io/jkrumm/basalt-ui-draw:0.4.1\n')
    expect(stampReadme(README, '0.4.1')).not.toContain('0.1.0')
  })

  test('refuses a README without the image and a version that is none', () => {
    expect(() => stampReadme('nothing', '1.0.0')).toThrow('names no')
    expect(() => stampReadme(README, 'latest')).toThrow('no x.y.z')
  })

  test('the repo README names an image', () => {
    expect(() =>
      stampReadme(readFileSync(resolve(import.meta.dir, '..', 'README.md'), 'utf8'), '9.9.9'),
    ).not.toThrow()
  })
})

describe('publish_readme', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  const sh = (cwd: string, script: string) => {
    const done = Bun.spawnSync(['bash', '-c', script], { cwd, env: process.env, stderr: 'pipe' })
    if (done.exitCode !== 0) throw new Error(done.stderr.toString())
    return done.stdout.toString().trim()
  }

  function setup() {
    const root = mkdtempSync(join(tmpdir(), 'release-test-'))
    dirs.push(root)
    const origin = join(root, 'origin.git')
    const clone = join(root, 'clone')
    sh(root, `git init -q --bare -b master origin.git && git clone -q origin.git clone`)
    sh(
      clone,
      'git config user.email t@example.com && git config user.name t && git config commit.gpgsign false',
    )
    writeFileSync(join(clone, 'README.md'), README)
    sh(clone, 'git add . && git commit -qm init && git push -q origin HEAD:master')
    cpSync(resolve(import.meta.dir, 'readme-release.ts'), join(clone, 'readme-release.ts'))
    return { origin, clone }
  }

  const publish = (clone: string, version: string) =>
    sh(
      clone,
      `source ${resolve(import.meta.dir, 'release.sh')}; SCRIPT_DIR=${clone}; publish_readme ${version}`,
    )

  test('fails when the README names no image, and pushes nothing', () => {
    const { origin, clone } = setup()
    writeFileSync(join(clone, 'README.md'), 'nothing\n')
    sh(clone, 'git commit -qam bare && git push -q origin HEAD:master')
    expect(() => publish(clone, '0.4.1')).toThrow()
    expect(sh(origin, 'git rev-list --count master')).toBe('2')
  })

  test('commits the version to master, and does nothing twice', () => {
    const { origin, clone } = setup()
    publish(clone, '0.4.1')
    expect(sh(origin, 'git show master:README.md')).toContain('basalt-ui-draw:0.4.1')
    expect(sh(origin, 'git log --format=%s master')).toBe('docs: the README runs 0.4.1\ninit')
    publish(clone, '0.4.1')
    expect(sh(origin, 'git rev-list --count master')).toBe('2')
  })
})
