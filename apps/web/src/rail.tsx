/**
 * The blocks of the shell's rail: the search box over the drawings and, under it, the drawing tree. Search is the
 * one index the palette's source (`drawPaletteSource`) reads too.
 */
import { DrawSearch, DrawTree } from 'basalt-ui-draw/react'
import type { DrawingId } from 'basalt-ui-draw/core'
import type { RailBlock } from 'basalt-ui/shell'

export function railBlocks(options: {
  active: DrawingId | undefined
  onOpen: (id: DrawingId) => void
}): RailBlock[] {
  const { active, onOpen } = options
  return [
    { kind: 'custom', id: 'search', render: () => <DrawSearch onOpen={onOpen} /> },
    { kind: 'custom', id: 'drawings', render: () => <DrawTree active={active} /> },
  ]
}
