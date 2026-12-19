// Where a workspace keeps what is not a drawing: snapshots, locks, the trash. A git folder must see only
// plain files, so its state lives outside it; any other folder keeps it in `<root>/.draw`, which `list`
// skips as a dot directory.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

/** Variables a git hook sets that would point `git -C <root>` at the hook's repository instead. */
const REPOSITORY_ENV = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_COMMON_DIR',
  'GIT_PREFIX',
]

/** The process environment with every variable that would point git at another repository removed. */
export function gitEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const name of REPOSITORY_ENV) delete env[name]
  return env
}

/** No git installed, no repository and a failing call all count as "not inside a work tree". */
export function insideGitWorkTree(root: string): Promise<boolean> {
  const env = gitEnvironment()
  return new Promise((done) => {
    execFile(
      'git',
      ['-C', root, 'rev-parse', '--is-inside-work-tree'],
      { env, timeout: 5000 },
      (error, stdout) => done(error === null && stdout.trim() === 'true'),
    )
  })
}

async function realRootOf(root: string): Promise<string> {
  try {
    return await realpath(root)
  } catch {
    return resolve(root)
  }
}

/**
 * The `stateDir` option wins. Inside a git work tree it is
 * `<XDG_STATE_HOME, else ~/.local/state>/basalt-ui-draw/<16 hex of the SHA-256 of realpath(root)>`;
 * anywhere else `<root>/.draw`.
 */
export async function resolveStateDir(root: string, option?: string): Promise<string> {
  if (option !== undefined) return resolve(option)
  const real = await realRootOf(root)
  if (!(await insideGitWorkTree(real))) return join(real, '.draw')
  const xdg = process.env['XDG_STATE_HOME']
  const base = xdg !== undefined && isAbsolute(xdg) ? xdg : join(homedir(), '.local', 'state')
  const key = createHash('sha256').update(real).digest('hex').slice(0, 16)
  return join(base, 'basalt-ui-draw', key)
}
