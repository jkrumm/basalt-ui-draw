// What lets an agent see what it drew: a render to look at, a lint of the layout, and Mermaid as a start.
// `render` uses the package's own export page, `check` and `mermaid` the official CLI (docs/spikes/render.md).

import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { WorkspaceError, parseDrawing, sceneHash, serialiseDrawing } from '../../core/index.js'
import type { DrawingFile, DrawingId, Workspace } from '../../core/index.js'
import { RenderError, renderDrawing } from '../../node/render.js'
import type { RenderFormat, RenderOptions } from '../../node/render.js'
import { CliError, EXIT, arg, readInput, saveDrawing } from '../command.js'
import type { Command, Invocation } from '../command.js'
import { ENGINE_COMMAND, NO_BROWSER, reasonOf, runExcalidraw, withTempDir } from '../excalidraw.js'

function usage(message: string): CliError {
  return new CliError(`${message}: run basalt-ui-draw render --help`, EXIT.usage)
}

function text(flag: string | boolean | undefined): string | undefined {
  return typeof flag === 'string' ? flag : undefined
}

interface RenderRequest {
  as: RenderFormat
  options: RenderOptions
}

/** The flags of `render`, checked before anything is read or started. */
function requestOf(flags: Invocation['flags']): RenderRequest {
  if (flags['preview'] === true) {
    const given = ['as', 'scale', 'dark', 'background', 'out'].find(
      (name) => flags[name] !== undefined,
    )
    if (given !== undefined) throw usage(`--preview takes no --${given}`)
  }
  const as = flags['preview'] === true ? 'svg' : (text(flags['as']) ?? 'png')
  if (as !== 'png' && as !== 'svg') throw usage('--as takes png or svg')
  const scale = Number(flags['scale'] ?? 1)
  if (!(scale >= 1 && scale <= 4)) throw usage('--scale takes a number from 1 to 4')
  if (text(flags['out'])?.endsWith('.excalidraw')) throw usage('--out is an image, not a drawing')
  const given = text(flags['background'])
  // `none` is the plain word for no page fill; the export page knows it as `transparent`
  const background = given === 'none' ? 'transparent' : given
  const browserPath = process.env['EXCALIDRAW_BROWSER_PATH']
  return {
    as,
    options: {
      as,
      scale,
      dark: flags['dark'] === true,
      ...(background === undefined ? {} : { background }),
      ...(browserPath ? { browserPath } : {}),
    },
  }
}

function previewPath(doc: DrawingFile): string {
  // The XDG spec says to ignore a relative value.
  const given = process.env['XDG_CACHE_HOME']
  const cache = given && isAbsolute(given) ? given : join(homedir(), '.cache')
  return join(cache, 'basalt-ui-draw', 'previews', `${sceneHash(doc)}.svg`)
}

async function rendered(id: DrawingId, doc: DrawingFile, options: RenderOptions) {
  try {
    return await renderDrawing(doc, options)
  } catch (error) {
    if (!(error instanceof RenderError)) throw error
    const next = {
      'no-browser': `${NO_BROWSER}${error.message.replace(/^[^(]*/, ' ').trimEnd()}, then run basalt-ui-draw render ${id}`,
      'missing-peer': `${error.message}: run ${ENGINE_COMMAND} render ${id}`,
      'not-built': `${error.message}: run bun run build`,
      failed: `cannot render ${id}, ${error.message}: run basalt-ui-draw render --help`,
    }
    throw new CliError(next[error.code])
  }
}

const render: Command = {
  name: 'render',
  usage:
    '<id> [--rev <rev>] [--as png|svg] [--scale <1-4>] [--dark] [--background <css color>|none] [--out <file>] [--preview]',
  summary: 'draw a drawing as a PNG or SVG file and print its path',
  args: [1, 1],
  options: {
    rev: { type: 'string' },
    as: { type: 'string' },
    scale: { type: 'string' },
    dark: { type: 'boolean' },
    background: { type: 'string' },
    out: { type: 'string' },
    preview: { type: 'boolean' },
  },
  async run(invocation) {
    const id = arg(invocation, 0)
    const { as, options } = requestOf(invocation.flags)
    const rev = text(invocation.flags['rev'])
    const doc =
      rev === undefined
        ? (await invocation.workspace.read(id)).doc
        : await invocation.workspace.readRevision(id, rev)
    const path =
      invocation.flags['preview'] === true
        ? previewPath(doc)
        : resolve(text(invocation.flags['out']) ?? `${basename(id, '.excalidraw')}.${as}`)
    const image = await rendered(id, doc, options)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, image)
    return { plain: path, json: { id, path, as } }
  },
}

export interface Finding {
  rule: string
  elementId: string
  elementIds: string[]
  severity: string
  message: string
}

/** The findings in the report `excalidraw check` prints; `incomplete` says what it could not check. */
export function findingsOf(report: string): { findings: Finding[]; incomplete: string[] } {
  const { issues } = JSON.parse(report) as {
    issues: { type: string; severity: string; elementIds?: string[]; message: string }[]
  }
  const findings: Finding[] = []
  const incomplete: string[] = []
  for (const { type, severity, elementIds = [], message } of issues) {
    const line = message.replace(/\s+/g, ' ')
    if (type === 'check_incomplete') incomplete.push(line)
    else
      findings.push({
        rule: type,
        elementId: elementIds[0] ?? '-',
        elementIds,
        severity,
        message: line,
      })
  }
  return { findings, incomplete }
}

/** An arrow this short draws nothing: `connect` gives 0 or 1 px to shapes 16 or 17 px apart. */
const NO_LENGTH = 1

/** The one lint the official CLI lacks. */
export function zeroLengthArrows(doc: DrawingFile): Finding[] {
  return doc.elements
    .filter((element) => element.type === 'arrow' && !element.isDeleted)
    .filter((element) => {
      const points = element['points']
      if (!Array.isArray(points)) return false
      const path = points as [number, number][]
      const [x0, y0] = path[0] ?? [0, 0]
      return path.every(([x, y]) => Math.hypot(x - x0, y - y0) <= NO_LENGTH)
    })
    .map(({ id }) => ({
      rule: 'zero_length_arrow',
      elementId: id,
      elementIds: [id],
      severity: 'warning',
      message: 'the arrow has no length and draws nothing: move its ends further apart',
    }))
}

const check: Command = {
  name: 'check',
  usage: '<id>',
  summary: 'lint the layout: one line per finding, exit 1 when there is one',
  args: [1, 1],
  async run(invocation) {
    const id = arg(invocation, 0)
    const { doc } = await invocation.workspace.read(id)
    const ran = await withTempDir(async (dir) => {
      const file = join(dir, 'drawing.excalidraw')
      await writeFile(file, serialiseDrawing(doc))
      return runExcalidraw(['check', file, '--strict', '--max-issues', '1000'], `check ${id}`)
    })
    let report: ReturnType<typeof findingsOf>
    try {
      report = findingsOf(ran.stdout)
    } catch {
      const reason = reasonOf(ran)
      const next =
        reason === NO_BROWSER
          ? `, then run basalt-ui-draw check ${id}`
          : `: run basalt-ui-draw show ${id}`
      throw new CliError(`cannot check ${id}, ${reason}${next}`)
    }
    const { incomplete } = report
    const findings = [...zeroLengthArrows(doc), ...report.findings]
    return {
      plain: findings
        .map((found) => `${id}:${found.elementId}: ${found.rule}: ${found.message}`)
        .join('\n'),
      json: findings,
      warnings: incomplete,
      ...(findings.length > 0 ? { exit: EXIT.failure } : {}),
    }
  },
}

async function exists(workspace: Workspace, id: DrawingId): Promise<boolean> {
  try {
    await workspace.read(id)
    return true
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === 'not-found') return false
    if (error instanceof WorkspaceError && error.code === 'invalid-file') return true
    throw error
  }
}

const mermaid: Command = {
  name: 'mermaid',
  usage: '<id> --from <file|->',
  summary: 'create a drawing from a Mermaid definition',
  args: [1, 1],
  options: { from: { type: 'string' } },
  async run(invocation) {
    const name = arg(invocation, 0)
    const id = name.endsWith('.excalidraw') ? name : `${name}.excalidraw`
    const from = text(invocation.flags['from'])
    if (from === undefined) {
      throw new CliError(
        'mermaid needs --from <file|->: run basalt-ui-draw mermaid --help',
        EXIT.usage,
      )
    }
    // Before the browser starts: an id that is taken is not worth the wait.
    if (await exists(invocation.workspace, id)) {
      throw new CliError(`${id} already exists: run basalt-ui-draw show ${id}`)
    }
    const definition = await readInput(from)
    const scene = await withTempDir(async (dir) => {
      const source = join(dir, 'diagram.mmd')
      const target = join(dir, 'diagram.excalidraw')
      await writeFile(source, definition)
      const ran = await runExcalidraw(
        ['mermaid', source, '--out', target],
        `mermaid ${id} --from ${from}`,
      )
      if (ran.exit !== 0) {
        throw new CliError(`${reasonOf(ran)}: run basalt-ui-draw mermaid ${id} --from ${from}`)
      }
      return readInput(target)
    })
    const parsed = parseDrawing(scene)
    if (!parsed.ok) {
      const [first] = parsed.problems
      throw new CliError(
        `the converted drawing is not valid, ${first?.message}: run basalt-ui-draw mermaid ${id} --from ${from}`,
      )
    }
    const rev = await saveDrawing(invocation.workspace, id, parsed.doc, null)
    return { plain: `created ${id}`, json: { id, rev } }
  },
}

export const renderCommands: Command[] = [render, check, mermaid]
