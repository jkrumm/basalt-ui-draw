import { createMemoryWorkspace } from 'basalt-ui-draw/core'
import { describe, expect, test } from 'bun:test'
import { drawSamplePreviews } from '../src/lib/sample-previews'
import { earlierSampleDrawings, sampleDrawings } from '../src/samples'

describe('drawSamplePreviews', () => {
  test('draws the samples the workspace holds and no other drawing', async () => {
    const workspace = createMemoryWorkspace()
    const [first] = sampleDrawings()
    const [old] = earlierSampleDrawings()
    if (first === undefined || old === undefined) throw new Error('no sample')
    await workspace.save(first.id, first.doc, null)
    await workspace.save(old.id, old.doc, null)
    await workspace.save('mine.excalidraw', first.doc, null)
    const drawn: string[] = []

    await drawSamplePreviews(
      workspace,
      { get: async () => undefined, put: async () => {} },
      async ({ id }) => drawn.push(id) > 0,
    )

    expect(drawn.toSorted()).toEqual([first.id, old.id].toSorted())
  })
})
