// the shared storage before the DOM, as in mounts.test.tsx: the package's core captures `setTimeout` when it loads
import '../../../packages/basalt-ui-draw/tests/react/support'
import { registerDom, unregisterDom } from './setup/dom'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BasaltProvider } from 'basalt-ui/router'

registerDom()
// the auth client takes its base URL from the page's origin when it loads
;(window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
  'http://localhost/',
)

// happy-dom has no popover API, which menus and dialogs call
Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} })

const { AccountPage } = await import('../src/components/account-page')
const { sessionQuery } = await import('../src/queries/session')

const at = '2026-12-01T00:00:00.000Z'
const link = {
  id: 'abc',
  drawingId: 'work/plan.excalidraw',
  url: 'https://draw.example.com/s/abc',
  createdAt: at,
  updatedAt: at,
}
const token = {
  id: 't1',
  name: 'laptop',
  prefix: 'bud_x',
  scope: 'write',
  createdAt: at,
  lastUsedAt: null,
}

const real = globalThis.fetch
let shares = [link]
const deleted: string[] = []
/** Token writes answer 500 while set; `held` keeps a later read of the list from ever answering. */
let failing: 'no' | 'yes' | 'held' = 'no'
let tokenReads = 0

beforeAll(() => {
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (failing !== 'no' && init?.method !== undefined) {
      return Response.json({ detail: 'The token was not changed.' }, { status: 500 })
    }
    if (init?.method === 'DELETE') {
      deleted.push(input)
      shares = []
      return new Response(null, { status: 204 })
    }
    if (input === '/api/shares') return Response.json({ shares })
    if (input === '/api/account/tokens') {
      tokenReads += 1
      if (failing === 'held' && tokenReads > 1) return new Promise<Response>(() => {})
      return Response.json({ tokens: [token] })
    }
    return Response.json({
      drawings: 1,
      bytes: 1,
      limits: { drawings: 2, bytes: 2, drawingBytes: 1 },
    })
  }) as typeof fetch
})

afterAll(async () => {
  globalThis.fetch = real
  await unregisterDom()
})

afterEach(() => {
  cleanup()
  failing = 'no'
  tokenReads = 0
})

const ui = () => within(document.body)

async function openRevoke(row: string): Promise<void> {
  const cells = await waitFor(() => ui().getByRole('row', { name: new RegExp(row) }))
  await act(async () => {
    fireEvent.click(
      within(cells).getByRole('button', { name: new RegExp(`^Actions for .*${row}`) }),
    )
  })
  await act(async () => {
    fireEvent.click(await waitFor(() => ui().getByRole('menuitem', { name: 'Revoke' })))
  })
}

function mount(): void {
  const client = new QueryClient()
  client.setQueryData(sessionQuery.queryKey, { login: 'octo' } as never)
  render(
    <QueryClientProvider client={client}>
      <BasaltProvider>
        <AccountPage />
      </BasaltProvider>
    </QueryClientProvider>,
  )
}

describe('/account', () => {
  test('lists a published link and revokes it after a confirm', async () => {
    mount()
    await openRevoke('work/plan')
    const dialog = await waitFor(() => ui().getByRole('alertdialog'))
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }))
    })
    await waitFor(() => expect(ui().getByText(/No published link/)).toBeTruthy())
    expect(deleted).toEqual(['/api/shares/abc'])
  })

  test('the confirm of a write token says the published links stay live', async () => {
    mount()
    await openRevoke('laptop')
    const dialog = await waitFor(() => ui().getByRole('alertdialog'))
    expect(dialog.textContent).toContain('Published links stay live')
  })

  test('a failed token revoke reads the list again', async () => {
    failing = 'yes'
    mount()
    await openRevoke('laptop')
    const dialog = await waitFor(() => ui().getByRole('alertdialog'))
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }))
    })
    await waitFor(() => expect(tokenReads).toBe(2))
  })

  test('a failed token create reads the list again and says why before the read ends', async () => {
    failing = 'held'
    mount()
    await waitFor(() => ui().getByRole('row', { name: /laptop/ }))
    await act(async () => {
      fireEvent.click(ui().getAllByRole('button', { name: 'New token' })[0] as HTMLElement)
    })
    const dialog = await waitFor(() => ui().getByRole('dialog'))
    const name = within(dialog).getByRole('textbox', { name: 'Name' }) as HTMLInputElement
    name.value = 'ci'
    await act(async () => {
      fireEvent.submit(name.closest('form') as HTMLFormElement)
    })
    await waitFor(() => expect(within(dialog).getByText('The token was not changed.')).toBeTruthy())
    expect(tokenReads).toBe(2)
  })
})
