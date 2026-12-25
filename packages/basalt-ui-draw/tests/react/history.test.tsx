import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import type { DrawingElement, DrawingFile } from '../../src/core/index.js'
import { DrawProvider, RevisionPanel, restoreDoc } from '../../src/react/index.js'
import { diffCounts, formatCounts } from '../../src/react/history/diff-counts.js'
import { createAutosaver } from '../../src/react/save/use-autosave.js'
import { ID, ManualClock, docOf, el, fakeApi, fakeEngine, seeded } from './save-support.js'
import { spied, storage } from './support.js'

afterEach(cleanup)

const byId = (doc: DrawingFile): Map<string, DrawingElement> =>
  new Map(doc.elements.map((element) => [element.id, element]))

const shown = (doc: DrawingFile): string[] =>
  doc.elements.filter((element) => !element.isDeleted).map((element) => element.id)

const old = docOf(el('kept', { version: 2 }), el('edited', { version: 3 }), el('gone'))
const current = docOf(el('kept', { version: 2 }), el('edited', { version: 7 }), el('new'))

describe('restoreDoc', () => {
  const restored = restoreDoc(current, old)

  test('gives every element a version above both inputs', () => {
    for (const element of restored.elements) {
      const before = Math.max(
        byId(old).get(element.id)?.version ?? 0,
        byId(current).get(element.id)?.version ?? 0,
      )
      expect(element.version).toBeGreaterThan(before)
    }
    expect(restored.elements.map((element) => element.id).toSorted()).toEqual([
      'edited',
      'gone',
      'kept',
      'new',
    ])
  })

  test('deletes what only the current drawing holds', () => {
    expect(byId(restored).get('new')?.isDeleted).toBe(true)
    expect(shown(restored)).toEqual(['kept', 'edited', 'gone'])
  })

  test('keeps the files of both, and a deletion the revision held', () => {
    const file = (id: string) => ({ id, dataURL: 'data:,', mimeType: 'image/png', created: 0 })
    const result = restoreDoc(
      { ...docOf(), files: { now: file('now') } },
      { ...docOf(el('dead', { isDeleted: true })), files: { earlier: file('earlier') } },
    )

    expect(Object.keys(result.files ?? {}).toSorted()).toEqual(['earlier', 'now'])
    expect(byId(result).get('dead')?.isDeleted).toBe(true)
  })
})

describe('diffCounts', () => {
  test('counts by id and version from the revision to the drawing now', () => {
    expect(formatCounts(diffCounts(old, current))).toBe('+1 added, ~1 changed, -1 removed')
  })

  test('a deleted element is absent', () => {
    const counts = diffCounts(docOf(el('a')), docOf(el('a', { isDeleted: true, version: 2 })))

    expect(counts).toEqual({ added: 0, changed: 0, removed: 1 })
  })
})

describe('an open canvas', () => {
  test('takes back an element whose deletion it saved, although its tombstone is newer', async () => {
    const { inner, rev, doc } = await seeded(docOf(el('a'), el('b')))
    const clock = new ManualClock()
    const { engine } = fakeEngine()
    const editor = fakeApi(doc.elements)
    const saver = createAutosaver({
      workspace: inner,
      id: ID,
      initial: { doc, rev },
      clock,
      engine: async () => engine,
    })
    saver.attach(editor.api)
    editor.edit([el('a'), el('b', { isDeleted: true, version: 9 })])
    await saver.flush()
    const saved = await inner.read(ID)
    await inner.save(ID, restoreDoc(saved.doc, doc), saved.rev)

    await saver.pull()

    expect(editor.elements().filter((element) => !element.isDeleted)).toHaveLength(2)
  })
})

const ui = () => within(document.body)

const REACT_SRC = join(import.meta.dir, '../../src/react')

/** Every file a module reaches by a value import, with the packages it names. */
function reach(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const visit = (file: string): void => {
    if (files.has(file)) return
    files.add(file)
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gms)) {
      const spec = match[1] as string
      if (!spec.startsWith('.')) packages.add(spec)
      else
        for (const ext of ['.ts', '.tsx']) {
          const path = join(dirname(file), spec.replace(/\.js$/, '') + ext)
          if (Bun.file(path).size > 0) visit(path)
        }
    }
  }
  visit(entry)
  return { files, packages }
}

describe('the weight of RevisionPanel', () => {
  test('reaches neither DrawProvider nor the drawing tree, so a host first load stays light', () => {
    const { files, packages } = reach(join(REACT_SRC, 'RevisionPanel.tsx'))

    expect([...files].filter((file) => file.endsWith('DrawProvider.tsx'))).toEqual([])
    expect([...packages].filter((name) => name.includes('ui/tree'))).toEqual([])
  })
})

describe('RevisionPanel', () => {
  async function mount(options: { backToFirst?: boolean; noPictures?: boolean } = {}) {
    const { inner, rev } = await seeded(docOf(el('a')))
    const second = await inner.save(ID, docOf(el('a'), el('b'), el('c')), rev)
    if (options.backToFirst && second.ok) await inner.save(ID, docOf(el('a')), second.rev)
    const ws = spied(inner)
    const fake = fakeEngine()
    if (options.noPictures) fake.failPreviews()
    render(
      <DrawProvider workspace={ws.workspace} storage={storage}>
        <RevisionPanel id={ID} engine={async () => fake.engine} />
      </DrawProvider>,
    )
    const list = await ui().findByRole('list', { name: 'Revisions' })
    return { ws, rows: within(list).getAllByRole('button') }
  }

  test('lists the revisions under the title History', async () => {
    const { rows } = await mount()

    expect(ui().getByRole('complementary', { name: 'History' })).toBeTruthy()
    expect(rows).toHaveLength(2)
    expect(within(rows[0] as HTMLElement).getByText('Current')).toBeTruthy()
  })

  test('takes the workspace as a prop where no provider is above it', async () => {
    const { inner } = await seeded(docOf(el('a')))
    const fake = fakeEngine()
    render(<RevisionPanel id={ID} workspace={inner} engine={async () => fake.engine} />)

    const list = await ui().findByRole('list', { name: 'Revisions' })

    expect(within(list).getAllByRole('button')).toHaveLength(1)
  })

  test('without a provider or a workspace it throws', () => {
    const quiet = console.error
    console.error = () => {}
    try {
      expect(() => render(<RevisionPanel id={ID} />)).toThrow(/DrawProvider/)
    } finally {
      console.error = quiet
    }
  })

  test('a picked revision shows its picture and what changed since', async () => {
    const { rows } = await mount()

    fireEvent.click(rows[1] as HTMLElement)

    await ui().findByText('+2 added, ~0 changed, -0 removed')
    await ui().findByRole('img', { name: 'The drawing at this revision' })
  })

  test('a later read that fails keeps the list shown', async () => {
    const { inner, rev } = await seeded(docOf(el('a')))
    let failing = false
    const workspace = {
      ...inner,
      history: async (id: string) => {
        if (failing) throw new Error('offline')
        return inner.history(id)
      },
    }
    const fake = fakeEngine()
    render(<RevisionPanel id={ID} workspace={workspace} engine={async () => fake.engine} />)
    await ui().findByRole('list', { name: 'Revisions' })
    const quiet = console.error
    const logged: unknown[] = []
    console.error = (...args: unknown[]) => logged.push(args.at(-1))
    try {
      failing = true
      await act(async () => {
        await inner.save(ID, docOf(el('b')), rev)
      })
      await waitFor(() => expect(logged).toContainEqual(new Error('offline')))
    } finally {
      console.error = quiet
    }

    expect(ui().getByRole('list', { name: 'Revisions' })).toBeTruthy()
    expect(ui().queryByText('The history did not load')).toBeNull()
  })

  test('a content saved twice is listed once, at its newest place', async () => {
    const { rows } = await mount({ backToFirst: true })

    expect(rows).toHaveLength(2)
    expect(within(rows[0] as HTMLElement).getByText('Current')).toBeTruthy()
  })

  test('a picture that fails leaves the counts', async () => {
    const { rows } = await mount({ noPictures: true })

    fireEvent.click(rows[1] as HTMLElement)

    await ui().findByText('No preview')
    expect(ui().getByText('+2 added, ~0 changed, -0 removed')).toBeTruthy()
  })

  test('a confirmed restore is one save against the current rev', async () => {
    const { ws, rows } = await mount()
    fireEvent.click(rows[1] as HTMLElement)
    fireEvent.click(ui().getByRole('button', { name: 'Restore' }))
    const dialog = await ui().findByRole('alertdialog')
    ws.calls.length = 0

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }))
    })

    // a call is recorded before it resolves, so wait for what was stored
    await waitFor(async () => expect(shown((await ws.workspace.read(ID)).doc)).toEqual(['a']))
    expect(ws.calls.filter((call) => call.startsWith('save('))).toHaveLength(1)
    await waitFor(() => expect(ui().queryAllByText('Current')).toHaveLength(1))
  })
})
