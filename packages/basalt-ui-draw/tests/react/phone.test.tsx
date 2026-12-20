import '../setup/dom'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { usePhone } from '../../src/react/phone/use-phone.js'
import { usePhoneProps } from '../../src/react/phone/use-phone-props.js'

// A screen of a set width: `matchMedia` answers basalt-ui's max-width query (in em) from it and tells its listeners.

const real = window.matchMedia
let width = 390
const listeners = new Set<() => void>()

function resize(next: number): void {
  width = next
  for (const listener of listeners) listener()
}

beforeEach(() => {
  width = 390
  window.matchMedia = (query: string) =>
    ({
      get matches() {
        const found = /max-width: ([\d.]+)(px|em)/.exec(query)
        return found !== null && width <= Number(found[1]) * (found[2] === 'em' ? 16 : 1)
      },
      media: query,
      addEventListener: (_: string, listener: () => void) => void listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener),
    }) as unknown as MediaQueryList
})

afterEach(() => {
  cleanup()
  listeners.clear()
  window.matchMedia = real
})

describe('usePhone', () => {
  test('is true at 390 px and false at 820 px, and follows a resize', () => {
    const { result } = renderHook(() => usePhone())
    expect(result.current).toBe(true)
    act(() => resize(820))
    expect(result.current).toBe(false)
    act(() => resize(599))
    expect(result.current).toBe(true)
  })
})

/** The hook's fragment as text, and its button. */
function Probe({ id }: { id: string }) {
  const { canvas, toggle } = usePhoneProps(id)
  return (
    <>
      <output>{JSON.stringify(canvas)}</output>
      {toggle}
    </>
  )
}

describe('usePhoneProps', () => {
  test('view mode until Edit, and again for another drawing', () => {
    const view = render(<Probe id="a" />)
    const fragment = () => view.getByRole('status').textContent
    expect(fragment()).toBe('{"viewModeEnabled":true}')
    fireEvent.click(view.getByRole('button', { name: 'Edit' }))
    expect(fragment()).toBe('{"viewModeEnabled":false}')
    fireEvent.click(view.getByRole('button', { name: 'Done' }))
    expect(fragment()).toBe('{"viewModeEnabled":true}')
    fireEvent.click(view.getByRole('button', { name: 'Edit' }))
    view.rerender(<Probe id="b" />)
    expect(fragment()).toBe('{"viewModeEnabled":true}')
    // back on the first drawing, it opens to read again
    view.rerender(<Probe id="a" />)
    expect(fragment()).toBe('{"viewModeEnabled":true}')
  })

  test('on a wider screen the fragment is empty and there is no button', () => {
    width = 820
    const view = render(<Probe id="a" />)
    expect(view.getByRole('status').textContent).toBe('{}')
    expect(view.queryByRole('button')).toBeNull()
  })
})
