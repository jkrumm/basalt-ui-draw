import '../setup/dom'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import type { ReactElement, ReactNode } from 'react'
import {
  mergeCanvasProps,
  registerExportTransform,
  runExportTransforms,
} from '../../src/react/canvas/extensions.js'
import type { ExportScene } from '../../src/react/canvas/extensions.js'
import { captureSheets, enterEditor } from '../../src/react/canvas/isolation.js'

// The editor itself runs in a browser (tests/browser/canvas-browser.test.ts); here the engine module is replaced
// by a stand-in that records when it is asked for and what the editor writes to html.

let requested = 0
let reset = 0
let failures = 0

function FakeEditor(props: {
  onExcalidrawAPI?: (api: unknown) => void
  children?: ReactNode
}): ReactElement {
  useEffect(() => {
    document.documentElement.setAttribute('dir', 'rtl')
    props.onExcalidrawAPI?.({ fake: true })
    return () => props.onExcalidrawAPI?.(null)
  }, [props])
  return <div data-testid="editor">{props.children}</div>
}

mock.module('../../src/react/canvas/engine.ts', () => ({
  DEFAULT_ASSET_PATH: '/draw-assets/',
  loadEngine: () => {
    requested += 1
    if (failures > 0) {
      failures -= 1
      return Promise.reject(new Error('chunk failed'))
    }
    return Promise.resolve({ Excalidraw: FakeEditor })
  },
  resetEngine: () => {
    reset += 1
  },
}))

const { DrawCanvas } = await import('../../src/react/DrawCanvas.js')

beforeEach(() => {
  requested = 0
  reset = 0
  failures = 0
  document.documentElement.setAttribute('lang', 'en')
  document.documentElement.removeAttribute('dir')
})

afterEach(() => {
  cleanup()
})

describe('DrawCanvas', () => {
  test('the editor module is not requested until DrawCanvas mounts', async () => {
    expect(requested).toBe(0)
    const view = render(<div />)
    expect(requested).toBe(0)
    view.rerender(<DrawCanvas />)
    expect(requested).toBe(1)
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
  })

  test('a skeleton holds the place while the editor loads', async () => {
    const view = render(<DrawCanvas />)
    expect(view.container.querySelector('[data-slot="skeleton"]')).not.toBeNull()
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    expect(view.container.querySelector('[data-slot="skeleton"]')).toBeNull()
  })

  test('a rejected import shows the Retry state, and Retry imports again', async () => {
    failures = 1
    const quiet = console.error
    const logged: unknown[] = []
    console.error = (...args: unknown[]) => logged.push(args.at(-1))
    const view = render(<DrawCanvas />)
    try {
      await waitFor(() => expect(view.getByText('The editor did not load')).not.toBeNull())
    } finally {
      console.error = quiet
    }
    expect(logged).toEqual([new Error('chunk failed')])
    fireEvent.click(view.getByRole('button', { name: 'Retry' }))
    expect(reset).toBe(1)
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    expect(requested).toBe(2)
  })

  test('onApi gets the editor API, and html is as found after unmount', async () => {
    const apis: unknown[] = []
    const view = render(<DrawCanvas onApi={(api) => apis.push(api)} />)
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    // The editor calls onApi from its effect, which can run after its DOM is there: wait for the call, not the markup.
    await waitFor(() => expect(apis.length).toBeGreaterThan(0))
    expect(apis[0]).toEqual({ fake: true })
    expect(document.documentElement.getAttribute('dir')).toBe('rtl')
    view.unmount()
    await waitFor(() => expect(document.documentElement.hasAttribute('dir')).toBe(false))
    expect(document.documentElement.getAttribute('lang')).toBe('en')
    expect(apis.at(-1)).toBeNull()
  })
})

describe('captureSheets', () => {
  test('switches the editor sheets off after a failed import too', async () => {
    const style = document.createElement('style')
    const load = async (): Promise<void> => {
      style.textContent = '.excalidraw { --zIndex-modal: 10; }'
      document.head.append(style)
      throw new Error('chunk failed')
    }
    await expect(captureSheets(load)).rejects.toThrow('chunk failed')
    expect(style.sheet?.disabled).toBe(true)
    const leave = enterEditor()
    expect(style.sheet?.disabled).toBe(false)
    leave()
    expect(style.sheet?.disabled).toBe(true)
    style.remove()
  })
})

describe('enterEditor', () => {
  test('with two editors open, html is restored when the last one leaves, to what it held before the first', () => {
    const html = document.documentElement
    const first = enterEditor()
    html.setAttribute('dir', 'rtl') // what the editor writes
    const second = enterEditor() // saves nothing: the first holds the snapshot
    first()
    expect(html.getAttribute('dir')).toBe('rtl')
    second()
    expect(html.hasAttribute('dir')).toBe(false)
    expect(html.getAttribute('lang')).toBe('en')
  })
})

describe('mergeCanvasProps', () => {
  test('chains two onChange functions in order', () => {
    const calls: string[] = []
    const merged = mergeCanvasProps(
      { onChange: () => void calls.push('save') },
      { onChange: () => void calls.push('notes') },
    )
    merged.onChange?.([], {} as never, {})
    expect(calls).toEqual(['save', 'notes'])
  })

  test('lets a paste through only when every onPaste returns true', async () => {
    const yes = mergeCanvasProps({ onPaste: () => true }, { onPaste: async () => true })
    expect(await yes.onPaste?.({} as never, null)).toBe(true)
    const no = mergeCanvasProps({ onPaste: () => true }, { onPaste: () => false })
    expect(no.onPaste?.({} as never, null)).toBe(false)
  })

  test('throws on a prop two parts set, and keeps distinct props', () => {
    expect(() => mergeCanvasProps({ theme: 'dark' }, { theme: 'light' })).toThrow('theme')
    expect(mergeCanvasProps({ theme: 'dark' }, { name: 'a' })).toEqual({ theme: 'dark', name: 'a' })
  })
})

describe('export transforms', () => {
  const scene: ExportScene = { elements: [], appState: {}, files: {} }

  test('are the identity with none registered', () => {
    expect(runExportTransforms(scene)).toBe(scene)
  })

  test('run in registration order until removed', () => {
    const remove = registerExportTransform((s) => ({
      ...s,
      appState: { ...s.appState, name: 'a' },
    }))
    const removeSecond = registerExportTransform((s) => ({
      ...s,
      appState: { ...s.appState, name: `${s.appState.name}b` },
    }))
    expect(runExportTransforms(scene).appState.name).toBe('ab')
    remove()
    expect(runExportTransforms(scene).appState.name).toBe('undefinedb')
    removeSecond() // the registry is the process's: a later file would run it
  })
})
