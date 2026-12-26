/**
 * The README's docker line names the newest release. `stampReadme` rewrites the version of the image in a README;
 * the release step (scripts/publish-readme.sh) commits it to master once npm serves the version, and scripts/release-pack.sh
 * stamps the copy that goes into the tarball.
 *
 * usage: bun scripts/readme-release.ts <x.y.z> [README path]   (default: README.md of the repo)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const IMAGE = /(ghcr\.io\/jkrumm\/basalt-ui-draw:)\d+\.\d+\.\d+/g

/** `text` with every image tag of this repo's container set to `version`; throws when it names none. */
export function stampReadme(text: string, version: string): string {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`'${version}' is no x.y.z version`)
  if (!IMAGE.test(text))
    throw new Error('the README names no ghcr.io/jkrumm/basalt-ui-draw:<version> image')
  IMAGE.lastIndex = 0
  return text.replace(IMAGE, (_, image: string) => `${image}${version}`)
}

if (import.meta.main) {
  const [version = '', path = resolve(import.meta.dir, '..', 'README.md')] = Bun.argv.slice(2)
  try {
    writeFileSync(path, stampReadme(readFileSync(path, 'utf8'), version))
  } catch (error) {
    console.error(`readme-release: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
