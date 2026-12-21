/**
 * The blocks of the shell's rail: the search box over the drawings and, under it, the drawing tree. Search is the
 * one index the palette's source (`drawPaletteSource`) reads too. A deployment with legal pages links them in the
 * rail's foot.
 */
import { DrawSearch, DrawTree } from 'basalt-ui-draw/react'
import type { DrawingId } from 'basalt-ui-draw/core'
import type { RailBlock } from 'basalt-ui/shell'
import { LegalLinks } from './components/LegalLinks'

export function railBlocks(options: {
  active: DrawingId | undefined
  onOpen: (id: DrawingId) => void
  legal?: boolean
}): RailBlock[] {
  const { active, onOpen, legal = false } = options
  const blocks: RailBlock[] = [
    { kind: 'custom', id: 'search', render: () => <DrawSearch onOpen={onOpen} /> },
    {
      kind: 'custom',
      id: 'drawings',
      // The tree opens a drawing through this, a drawing it made included; a folder's activation never gets here.
      render: () => <DrawTree active={active} onActiveChange={onOpen} />,
    },
  ]
  if (legal) {
    blocks.push({
      kind: 'custom',
      id: 'legal',
      placement: 'bottom',
      render: () => (
        <div className="px-2">
          <LegalLinks />
        </div>
      ),
    })
  }
  return blocks
}
