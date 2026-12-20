// Before the DOM: `core` captures `setTimeout` when it loads (see mounts.test.tsx).
import 'basalt-ui-draw/core'
import { registerDom, unregisterDom } from './setup/dom'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, within } from '@testing-library/react'
import type { HostedConfig } from '../src/queries/hosted'

registerDom()

// Better Auth's client reads the page's origin when it is loaded.
;(window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
  'https://draw.example.com/',
)
const { SignInDialog } = await import('../src/components/SignIn')
const { railBlocks } = await import('../src/rail')
const { hostedQuery } = await import('../src/queries/hosted')

afterAll(unregisterDom)
afterEach(cleanup)

const IMPRINT = 'https://example.com/imprint'
const PRIVACY = 'https://example.com/privacy'
const SENTENCE = 'By signing in you accept the privacy notice.'

const footer = () => {
  const block = railBlocks({ active: undefined, onOpen: () => {}, legal: true }).find(
    (one) => one.id === 'legal',
  )
  if (block?.kind !== 'custom') throw new Error('no legal block')
  return block.render({} as never)
}

function mount(urls: { imprintUrl?: string; privacyUrl?: string }) {
  const config: HostedConfig = { hosted: true, signup: 'open', ...urls }
  const queryClient = new QueryClient()
  queryClient.setQueryData(hostedQuery.queryKey, config)
  render(
    <QueryClientProvider client={queryClient}>
      <SignInDialog open onOpenChange={() => {}} />
      <div data-testid="footer">{footer()}</div>
    </QueryClientProvider>,
  )
  const page = within(document.body)
  const dialog = within(page.getByRole('dialog', { hidden: true }))
  const foot = within(page.getByTestId('footer'))
  const hrefs = (scope: typeof dialog) =>
    scope
      .queryAllByRole('link', { hidden: true })
      .map((link) => [link.textContent, link.getAttribute('href')])
  return { dialog, hrefs: () => [hrefs(dialog), hrefs(foot)] }
}

describe('the legal links', () => {
  test('both pages are linked in the sign-in dialog and the footer', () => {
    const { dialog, hrefs } = mount({ imprintUrl: IMPRINT, privacyUrl: PRIVACY })
    const both = [
      ['Imprint', IMPRINT],
      ['Privacy', PRIVACY],
    ]
    expect(hrefs()).toEqual([both, both])
    expect(dialog.queryByText(SENTENCE)).not.toBeNull()
  })

  test('one set page is the one link', () => {
    const { dialog, hrefs } = mount({ imprintUrl: IMPRINT })
    const one = [['Imprint', IMPRINT]]
    expect(hrefs()).toEqual([one, one])
    expect(dialog.queryByText(SENTENCE)).toBeNull()
  })

  test('with none there is no link and no sentence', () => {
    const { dialog, hrefs } = mount({})
    expect(hrefs()).toEqual([[], []])
    expect(dialog.queryByText(SENTENCE)).toBeNull()
    expect(
      dialog.queryByRole('button', { name: 'Continue with GitHub', hidden: true }),
    ).not.toBeNull()
  })
})
