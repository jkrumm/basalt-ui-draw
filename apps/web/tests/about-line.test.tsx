import 'basalt-ui-draw/core'
import { registerDom, unregisterDom } from './setup/dom'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import type { HostedConfig } from '../src/queries/hosted'
import type { SessionUser } from '../src/queries/session'

registerDom()
;(window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
  'https://draw.example.com/',
)
const { AboutLine } = await import('../src/components/AboutLine')
const { hostedQuery } = await import('../src/queries/hosted')
const { sessionQuery } = await import('../src/queries/session')

afterAll(unregisterDom)
afterEach(cleanup)

function mount(config: HostedConfig, user: SessionUser | null) {
  const queryClient = new QueryClient()
  queryClient.setQueryData(hostedQuery.queryKey, config)
  queryClient.setQueryData(sessionQuery.queryKey, user)
  return render(
    <QueryClientProvider client={queryClient}>
      <AboutLine />
    </QueryClientProvider>,
  )
}

describe('AboutLine', () => {
  test('a visitor of the hosted app reads what it is and gets the repo', () => {
    const view = mount({ hosted: true, signup: 'open' }, null)
    expect(view.container.textContent).toContain('Excalidraw drawings that stay in your browser.')
    expect(view.getByRole('link', { name: 'Source on GitHub' }).getAttribute('href')).toBe(
      'https://github.com/jkrumm/basalt-ui-draw',
    )
    expect(view.getByRole('link', { name: 'Built with Basalt UI' }).getAttribute('href')).toBe(
      'https://basalt-ui.com',
    )
    expect(view.getByRole('link', { name: 'Notes in Vault' }).getAttribute('href')).toBe(
      'https://vault.basalt-ui.com',
    )
  })

  test('nothing on a self-hosted instance', () => {
    expect(mount({ hosted: false }, null).container.textContent).toBe('')
  })

  test('nothing when signed in', () => {
    const user = { id: '1', login: 'a', name: 'A', image: undefined, sessionId: 's' }
    expect(mount({ hosted: true, signup: 'open' }, user).container.textContent).toBe('')
  })
})
