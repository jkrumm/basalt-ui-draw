import '../setup/dom'
import { afterAll, describe, expect, mock, test } from 'bun:test'
import { act, render, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import type { ReactElement } from 'react'
import { DrawProvider } from '../../src/react/DrawProvider.js'
import type { SaveState } from '../../src/react/save/use-autosave.js'
import { ID, docOf, el, fakeApi, fakeEngine, seeded } from './save-support.js'
import { storage } from './support.js'

// DrawDocument's own wiring of the live view, on an editor the test initialises by hand.

const editor = fakeApi()
let scenes = 0
const updateScene = editor.api.updateScene.bind(editor.api)
editor.api.updateScene = (scene) => {
  if (scene.elements !== undefined) scenes += 1
  updateScene(scene)
}

let initialize: (() => void) | undefined

function FakeEditor(props: {
  onExcalidrawAPI?: (api: unknown) => void
  onInitialize?: (api: unknown) => void
}): ReactElement {
  const { onExcalidrawAPI, onInitialize } = props
  initialize = () => onInitialize?.(editor.api)
  // as the editor does: the API is handed out on mount, before initialData is applied
  useEffect(() => {
    onExcalidrawAPI?.(editor.api)
  }, [onExcalidrawAPI])
  return <div data-testid="editor" />
}

const path = '../../src/react/canvas/engine.ts'
const original = { ...(await import('../../src/react/canvas/engine.js')) }
mock.module(path, () => ({
  ...original,
  loadEngine: async () => ({
    ...fakeEngine().engine,
    Excalidraw: FakeEditor,
    FONT_FAMILY: { Nunito: 6, Excalifont: 5 },
  }),
}))
afterAll(() => {
  mock.module(path, () => original)
})

const { DrawDocument } = await import('../../src/react/DrawDocument.js')

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 3)))
}

describe('DrawDocument live view', () => {
  test('a write waits for the editor to have loaded initialData, then shows', async () => {
    const { inner, rev } = await seeded()
    const view = render(
      <DrawProvider workspace={inner} storage={storage}>
        <DrawDocument id={ID} />
      </DrawProvider>,
    )
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    await act(async () => void (await inner.save(ID, docOf(el('agent')), rev)))
    await settle()
    expect(scenes).toBe(0)
    await act(async () => initialize?.())
    await settle()
    expect(scenes).toBe(1)
    expect(editor.elements().map((e) => e.id)).toEqual(['agent'])
  })

  test('a drawing with elements is fitted once the editor loaded it, never past 100 %', async () => {
    const { inner, rev } = await seeded()
    await inner.save(ID, docOf(el('far', { x: 4000 })), rev)
    editor.edit([el('far', { x: 4000 })])
    editor.views.length = 0
    const view = render(
      <DrawProvider workspace={inner} storage={storage}>
        <DrawDocument id={ID} />
      </DrawProvider>,
    )
    await waitFor(() => expect(view.queryByTestId('editor')).not.toBeNull())
    await act(async () => initialize?.())
    expect(editor.views).toEqual([
      {
        target: editor.elements(),
        fit: 'scale-down',
        animation: false,
        offsets: { ui: true },
      },
    ])
  })

  test('a drawing that is not there reports no save state and offers no Retry', async () => {
    const { inner } = await seeded()
    const states: string[] = []
    const onStatus = (state: SaveState): void => void states.push(state.kind)
    const view = render(
      <DrawProvider workspace={inner} storage={storage}>
        <DrawDocument id="nowhere.excalidraw" onStatus={onStatus} />
      </DrawProvider>,
    )
    await waitFor(() => expect(view.queryByText('The drawing did not open')).not.toBeNull())
    expect(states).toEqual(['closed'])
    expect(view.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
