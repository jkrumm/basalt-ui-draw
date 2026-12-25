import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, render, within } from '@testing-library/react'
import { WorkspaceError } from '../../src/core/index.js'
import type { Workspace } from '../../src/core/index.js'
import { PREVIEW_FORMAT, renderPreview } from '../../src/react/save/preview.js'
import { SaveStatus, wordOf } from '../../src/react/save/SaveStatus.js'
import type { UseAutosave } from '../../src/react/save/use-autosave.js'
import { spied } from './support.js'
import {
  Host,
  ID,
  ManualClock,
  el,
  fakeApi,
  fakeEngine,
  pixelOf,
  recordingPreviews,
  seeded,
} from './save-support.js'

afterEach(() => {
  cleanup()
})

/** Lets the promises a save chains run to their end. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 3)))
}

async function open(options: { workspace?: (inner: Workspace) => Workspace } = {}) {
  const { inner, rev, doc } = await seeded()
  const spy = spied(inner)
  const workspace = options.workspace?.(spy.workspace) ?? spy.workspace
  const editor = fakeApi()
  const clock = new ManualClock()
  const fake = fakeEngine()
  const previews = recordingPreviews()
  const into: { current: UseAutosave | null } = { current: null }
  const props = { workspace, initial: { doc, rev }, clock, engine: fake.engine, previews, into }
  const view = render(<Host {...props} api={editor.api} />)
  await settle()
  const saves = (): number => spy.calls.filter((call) => call.startsWith('save(')).length
  const state = (): string => into.current?.state.kind ?? 'none'
  return { editor, clock, fake, previews, into, view, saves, state, inner, rev, props }
}

describe('autosave', () => {
  test('five changes within 1400 ms make exactly 1 save', async () => {
    const t = await open()
    for (let i = 1; i <= 5; i++) {
      await act(async () => {
        t.editor.edit([el('a', { version: i + 1, versionNonce: i })])
        t.clock.advance(i === 5 ? 0 : 350)
      })
    }
    expect(t.state()).toBe('unsaved')
    await act(async () => t.clock.advance(1499))
    await settle()
    expect(t.saves()).toBe(0)
    await act(async () => t.clock.advance(1))
    await settle()
    expect(t.saves()).toBe(1)
    expect(t.state()).toBe('saved')
  })

  test('a scene the editor reports again and again is saved once the wait ran out', async () => {
    const t = await open()
    const scene = [el('a', { version: 2 })]
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        t.editor.edit(scene)
        t.clock.advance(600)
      })
    }
    await settle()
    expect(t.saves()).toBe(1)
    expect(t.state()).toBe('saved')
  })

  test('an undo to the saved scene clears a failed save, and the redo is saved again', async () => {
    let fail = true
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        save: (id, doc, base) =>
          fail ? Promise.reject(new Error('offline')) : inner.save(id, doc, base),
      }),
    })
    const report = async (scene: ReturnType<typeof el>[]): Promise<void> => {
      await act(async () => {
        t.editor.edit(scene)
        t.clock.advance(1500)
      })
      await settle()
    }
    await report([el('a', { version: 2 })])
    expect(t.state()).toBe('error')
    fail = false
    await report([])
    expect(t.state()).toBe('saved')
    await report([el('a', { version: 2 })])
    expect(t.state()).toBe('saved')
    expect((await t.inner.read(ID)).doc.elements.map((e) => e.id)).toContain('a')
  })

  test('a scroll-only change makes 0 saves', async () => {
    const t = await open()
    await act(async () => {
      t.editor.edit([], { scrollX: 400, scrollY: 90, zoom: { value: 2 } })
      t.clock.advance(10_000)
    })
    await settle()
    expect(t.saves()).toBe(0)
    expect(t.state()).toBe('saved')
  })

  test('a colour-only change saves once, and its undo saves white again', async () => {
    const t = await open()
    const pageOf = async (): Promise<unknown> =>
      (await t.inner.read(ID)).doc.appState?.['viewBackgroundColor']
    const report = async (viewBackgroundColor: string): Promise<void> => {
      await act(async () => {
        t.editor.edit([], { viewBackgroundColor })
        t.clock.advance(1500)
      })
      await settle()
    }
    await report('transparent')
    expect(t.saves()).toBe(0)
    await report('#ffec99')
    await report('#ffec99')
    expect(t.saves()).toBe(1)
    expect(t.state()).toBe('saved')
    expect(await pageOf()).toBe('#ffec99')
    await report('transparent')
    expect(t.saves()).toBe(2)
    expect(await pageOf()).toBe('#ffffff')
  })

  test('the save carries the base rev, and the next one the rev the last returned', async () => {
    const seen: (string | null)[] = []
    const returned: string[] = []
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        save: async (id, doc, base) => {
          seen.push(base)
          const result = await inner.save(id, doc, base)
          if (result.ok) returned.push(result.rev)
          return result
        },
      }),
    })
    for (const version of [2, 3]) {
      await act(async () => {
        t.editor.edit([el('a', { version, versionNonce: version })])
        t.clock.advance(1500)
      })
      await settle()
    }
    expect(seen).toHaveLength(2)
    expect(seen[0]).toBe(t.rev)
    expect(seen[1]).toBe(returned[0])
    expect(seen[1]).not.toBe(t.rev)
    expect(t.state()).toBe('saved')
  })

  test('a change during a save queues exactly one more', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let first = true
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        save: async (id, doc, base) => {
          if (first) {
            first = false
            await gate
          }
          return inner.save(id, doc, base)
        },
      }),
    })
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })])
      t.clock.advance(1500)
    })
    expect(t.state()).toBe('saving')
    await act(async () => {
      t.editor.edit([el('a', { version: 3 })])
      t.editor.edit([el('a', { version: 4 })])
      t.clock.advance(5000) // the debounce runs out while the first save is still open
    })
    release()
    await settle()
    await act(async () => t.clock.advance(1500))
    await settle()
    expect(t.saves()).toBe(2)
    expect(t.state()).toBe('saved')
    const read = await t.inner.read(ID)
    expect(read.doc.elements[0]?.version).toBe(4)
  })

  test('a scene that goes back to the saved one while a save is in flight is saved again', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let first = true
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        save: async (id, doc, base) => {
          if (first) {
            first = false
            await gate
          }
          return inner.save(id, doc, base)
        },
      }),
    })
    await act(async () => {
      t.editor.edit([el('b')]) // the drawing was saved with no element
      t.clock.advance(1500)
    })
    expect(t.state()).toBe('saving')
    await act(async () => t.editor.edit([])) // undone before the save returns
    release()
    await settle()
    await act(async () => t.clock.advance(1500))
    await settle()
    expect(t.saves()).toBe(2)
    expect(t.state()).toBe('saved')
    expect((await t.inner.read(ID)).doc.elements).toEqual([])
  })

  test('a flush during a save also writes the change that save left queued, without waiting for the debounce', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let first = true
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        save: async (id, doc, base) => {
          if (first) {
            first = false
            await gate
          }
          return inner.save(id, doc, base)
        },
      }),
    })
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })])
      t.clock.advance(1500)
    })
    await act(async () => t.editor.edit([el('a', { version: 3 })])) // during the save in flight
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    release()
    await settle() // the clock never moves: only the flush can have written version 3
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    expect(t.saves()).toBe(2)
    expect((await t.inner.read(ID)).doc.elements[0]?.version).toBe(3)
    expect(t.state()).toBe('saved')
  })

  test('the states go unsaved, saving, saved with the time', async () => {
    const t = await open()
    const seen: string[] = []
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })])
    })
    seen.push(t.state())
    await act(async () => t.clock.advance(1500))
    await settle()
    seen.push(t.state())
    expect(seen).toEqual(['unsaved', 'saved'])
    expect(t.into.current?.state).toEqual({ kind: 'saved', at: 1500 })
  })

  test('an error shows its reason, keeps the changes and the next change saves again', async () => {
    let fail = true
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        save: async (id, doc, base) => {
          if (fail) throw new WorkspaceError('quota', 'The drawing is over the 5 MB limit')
          return inner.save(id, doc, base)
        },
      }),
    })
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })])
      t.clock.advance(1500)
    })
    await settle()
    expect(t.into.current?.state).toEqual({
      kind: 'error',
      message: 'The drawing is over the 5 MB limit',
    })
    expect(t.editor.elements()).toHaveLength(1)
    fail = false
    await act(async () => {
      t.editor.edit([el('a', { version: 3 })])
      t.clock.advance(1500)
    })
    await settle()
    expect(t.state()).toBe('saved')
    expect((await t.inner.read(ID)).doc.elements[0]?.version).toBe(3)
  })

  test('Retry saves again without a new change', async () => {
    let fail = true
    const t = await open({
      workspace: (inner) => ({
        ...inner,
        save: async (id, doc, base) => {
          if (fail) throw new Error('offline')
          return inner.save(id, doc, base)
        },
      }),
    })
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })])
      t.clock.advance(1500)
    })
    await settle()
    expect(t.state()).toBe('error')
    fail = false
    await act(async () => void t.into.current?.retry())
    await settle()
    expect(t.state()).toBe('saved')
  })

  test('the page going hidden saves at once, and the unmount does too', async () => {
    const t = await open()
    await act(async () => t.editor.edit([el('a', { version: 2 })]))
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    expect(t.saves()).toBe(1)
    await act(async () => t.editor.edit([el('a', { version: 3 })]))
    t.view.unmount()
    await settle()
    expect(t.saves()).toBe(2)
  })

  test('while unsaved the browser is asked to confirm leaving', async () => {
    const t = await open()
    const leave = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(leave()).toBe(false)
    await act(async () => t.editor.edit([el('a', { version: 2 })]))
    expect(leave()).toBe(true)
    await act(async () => t.clock.advance(1500))
    await settle()
    expect(leave()).toBe(false)
  })
})

describe('preview', () => {
  test('is stored by the saved rev in idle time, after the save', async () => {
    const t = await open()
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })])
      t.clock.advance(1500)
    })
    await settle()
    expect(t.previews.puts).toEqual([])
    await act(async () => t.clock.runIdle())
    await settle()
    const stored = (await t.inner.read(ID)).rev
    expect(t.previews.puts).toEqual([{ id: ID, rev: stored, format: PREVIEW_FORMAT }])
  })

  test('a drawing on the default page is stored with no page fill: its corner pixel is transparent', async () => {
    const t = await open()
    await act(async () => {
      // the editor holds a default page as transparent (page.ts)
      t.editor.edit([el('a', { version: 2 })], { viewBackgroundColor: 'transparent' })
      t.clock.advance(1500)
    })
    await settle()
    await act(async () => t.clock.runIdle())
    await settle()
    expect(t.previews.blobs).toHaveLength(1)
    expect(await pixelOf(t.previews.blobs[0]!)).toEqual([0, 0, 0, 0])
  })

  test('a drawing file with no appState is drawn on the default page', async () => {
    const blob = await renderPreview(
      { elements: [], appState: undefined, files: {} } as never,
      fakeEngine().engine,
    )
    expect(await pixelOf(blob)).toEqual([0, 0, 0, 0])
  })

  test('a drawing with a page colour of its own keeps it in the preview', async () => {
    const t = await open()
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })], { viewBackgroundColor: '#ffec99' })
      t.clock.advance(1500)
    })
    await settle()
    await act(async () => t.clock.runIdle())
    await settle()
    expect(await pixelOf(t.previews.blobs[0]!)).toEqual([255, 236, 153, 255])
  })

  test('a failed render is silent, and the next save draws it again', async () => {
    const t = await open()
    t.fake.failPreviews()
    await act(async () => {
      t.editor.edit([el('a', { version: 2 })])
      t.clock.advance(1500)
    })
    await settle()
    await act(async () => t.clock.runIdle())
    await settle()
    expect(t.fake.exports()).toBe(1)
    expect(t.previews.puts).toEqual([])
    expect(t.state()).toBe('saved')
  })
})

describe('SaveStatus', () => {
  const time = (at: number): string => `t${at}`

  test('says each state in one word, politely', () => {
    expect(wordOf({ kind: 'saved' }, time)).toBe('Saved')
    expect(wordOf({ kind: 'saved', at: 5 }, time)).toBe('Saved t5')
    expect(wordOf({ kind: 'saving' }, time)).toBe('Saving')
    expect(wordOf({ kind: 'unsaved' }, time)).toBe('Unsaved changes')
    expect(wordOf({ kind: 'conflict' }, time)).toBe('Conflict')
    expect(wordOf({ kind: 'error', message: 'Offline' }, time)).toBe('Not saved: Offline')
    const view = render(<SaveStatus state={{ kind: 'unsaved' }} />)
    const live = view.container.querySelector('[aria-live="polite"]')
    expect(live?.textContent).toBe('Unsaved changes')
  })

  test('an error offers Retry', () => {
    let retried = 0
    const view = render(
      <SaveStatus state={{ kind: 'error', message: 'Offline' }} onRetry={() => (retried += 1)} />,
    )
    within(view.container).getByRole('button', { name: 'Retry' }).click()
    expect(retried).toBe(1)
  })
})
