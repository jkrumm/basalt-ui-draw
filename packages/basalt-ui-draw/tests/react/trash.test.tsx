import '../setup/dom'
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { createMemoryWorkspace } from '../../src/core/index.js'
import { DrawProvider, TRASH_DAYS, TrashView, daysLeft } from '../../src/react/index.js'
import { seed, spied, storage } from './support.js'
import type { Spied } from './support.js'

const DAY = 24 * 60 * 60 * 1000
const START = Date.UTC(2026, 11, 1, 12, 0, 0)

let ws: Spied

const ui = () => within(document.body)

const mount = () =>
  render(
    <DrawProvider workspace={ws.workspace} storage={storage}>
      <TrashView />
    </DrawProvider>,
  )

beforeEach(() => {
  storage.clear()
  setSystemTime(new Date(START))
  ws = spied(createMemoryWorkspace())
})

afterEach(() => {
  cleanup()
  setSystemTime()
})

describe('daysLeft', () => {
  test('is 30 less the whole days since removal, never below 0', () => {
    const at = new Date(START).toISOString()

    expect(TRASH_DAYS).toBe(30)
    expect(daysLeft(at, START)).toBe(30)
    expect(daysLeft(at, START + DAY - 1)).toBe(30)
    expect(daysLeft(at, START + DAY)).toBe(29)
    expect(daysLeft(at, START + 29 * DAY + 1)).toBe(1)
    expect(daysLeft(at, START + 45 * DAY)).toBe(0)
    expect(daysLeft(at, START - DAY)).toBe(30)
  })
})

describe('TrashView', () => {
  test('a drawing trashed 1 day ago shows 29 days left', async () => {
    await seed(ws.workspace, ['plans/roadmap.excalidraw'])
    await ws.workspace.trash('plans/roadmap.excalidraw')
    setSystemTime(new Date(START + DAY))

    mount()

    const row = (await ui().findByText('plans/roadmap')).closest('li') as HTMLElement
    expect(within(row).getByText(/29 days left/)).toBeTruthy()
    expect(within(row).getByText(/Removed/)).toBeTruthy()
  })

  test('says "1 day left" in the singular', async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    await ws.workspace.trash('a.excalidraw')
    setSystemTime(new Date(START + 29 * DAY))

    mount()

    await ui().findByText(/1 day left/)
  })

  test('Restore calls restore and the row goes', async () => {
    await seed(ws.workspace, ['a.excalidraw', 'b.excalidraw'])
    await ws.workspace.trash('a.excalidraw')
    await ws.workspace.trash('b.excalidraw')
    mount()
    await ui().findByText('a')
    ws.calls.length = 0

    const row = ui().getByText('a').closest('li') as HTMLElement
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Restore' }))
    })

    await waitFor(() => expect(ui().queryByText('a')).toBeNull())
    expect(ws.calls).toContain('restore(a.excalidraw)')
    expect(ui().getByText('b')).toBeTruthy()
    const live = await ws.workspace.list()
    expect(live.drawings.map((entry) => entry.id)).toEqual(['a.excalidraw'])
  })

  test('two trashed copies of one drawing show one row, and restoring it leaves none that cannot come back', async () => {
    await seed(ws.workspace, ['x.excalidraw'])
    await ws.workspace.trash('x.excalidraw')
    await seed(ws.workspace, ['x.excalidraw'])
    await ws.workspace.trash('x.excalidraw')
    mount()
    const row = (await ui().findByText('x')).closest('li') as HTMLElement
    expect(ui().getAllByRole('button', { name: 'Restore' })).toHaveLength(1)

    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Restore' }))
    })

    // The older copy stays in the store until its 30 days pass, but its id is live: no Restore that would fail.
    await waitFor(() => expect(ui().queryByRole('button', { name: 'Restore' })).toBeNull())
    expect(ui().getByText('Trash is empty')).toBeTruthy()
  })

  test('a store that keeps drawings 7 days is shown with its 7', async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    await ws.workspace.trash('a.excalidraw')
    setSystemTime(new Date(START + 2 * DAY))
    render(
      <DrawProvider workspace={ws.workspace} storage={storage}>
        <TrashView days={7} />
      </DrawProvider>,
    )

    await ui().findByText(/5 days left/)
  })

  test('an empty trash says so', async () => {
    mount()

    await ui().findByText('Trash is empty')
  })

  test('has no way to delete for good', async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    await ws.workspace.trash('a.excalidraw')
    mount()
    await ui().findByText('a')

    const names = ui()
      .getAllByRole('button')
      .map((button) => button.textContent)

    expect(names).toEqual(['Restore'])
  })

  test('a drawing trashed elsewhere shows without a reload of the page', async () => {
    await seed(ws.workspace, ['a.excalidraw'])
    mount()
    await ui().findByText('Trash is empty')

    await ws.workspace.trash('a.excalidraw')
    await act(async () => {
      window.dispatchEvent(new window.Event('focus'))
    })

    await ui().findByText('a')
  })
})
