import type { Workspace } from 'basalt-ui-draw/core'
import { drawStoredPreview } from 'basalt-ui-draw/react'
import type { PreviewStore } from 'basalt-ui-draw/react'
import { SAMPLE_IDS } from '../samples'

/** Draws the missing previews of the samples this workspace holds, one at a time. */
export async function drawSamplePreviews(
  workspace: Workspace,
  previews: PreviewStore,
  draw: typeof drawStoredPreview = drawStoredPreview,
): Promise<void> {
  const { drawings } = await workspace.list()
  for (const { id } of drawings) {
    if (SAMPLE_IDS.has(id)) await draw({ workspace, id, previews })
  }
}

/** The same once the page is idle, so the editor's chunk never delays the first render. Returns the cancel. */
export function drawSamplePreviewsWhenIdle(
  workspace: Workspace,
  previews: PreviewStore,
): () => void {
  const run = (): void =>
    void drawSamplePreviews(workspace, previews).catch((error: unknown) =>
      console.warn('the sample previews were not drawn', error),
    )
  // Safari has no requestIdleCallback
  if (typeof window.requestIdleCallback !== 'function') {
    const timer = window.setTimeout(run, 1000)
    return () => window.clearTimeout(timer)
  }
  const handle = window.requestIdleCallback(run, { timeout: 5000 })
  return () => window.cancelIdleCallback(handle)
}
