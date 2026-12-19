// The tools of the editor as one basalt toggle group, bound to `setActiveTool` and the active tool.

import { ControlHome } from 'basalt-ui/controls'
import { Segmented, SegmentedItem } from 'basalt-ui/ui/segmented'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import {
  ArrowRight,
  Circle,
  Diamond,
  Eraser,
  Image,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  Type,
} from 'lucide-react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ReactElement } from 'react'
import type { IconComponent } from 'basalt-ui'

export const TOOLS = [
  { type: 'selection', label: 'Select', icon: MousePointer2 },
  { type: 'rectangle', label: 'Rectangle', icon: Square },
  { type: 'diamond', label: 'Diamond', icon: Diamond },
  { type: 'ellipse', label: 'Ellipse', icon: Circle },
  { type: 'arrow', label: 'Arrow', icon: ArrowRight },
  { type: 'line', label: 'Line', icon: Minus },
  { type: 'freedraw', label: 'Draw', icon: Pencil },
  { type: 'text', label: 'Text', icon: Type },
  { type: 'image', label: 'Image', icon: Image },
  { type: 'eraser', label: 'Eraser', icon: Eraser },
] as const satisfies readonly { type: string; label: string; icon: IconComponent }[]

type ToolType = (typeof TOOLS)[number]['type']

const isTool = (value: string): value is ToolType => TOOLS.some((tool) => tool.type === value)

export interface ToolbarProps {
  api: Pick<ExcalidrawImperativeAPI, 'setActiveTool'>
  /** The editor's active tool; one that is no button here (a laser, a hand) leaves every button off. */
  active: string
}

export function Toolbar({ api, active }: ToolbarProps): ReactElement {
  return (
    <ControlHome home="command">
      <Segmented<ToolType>
        aria-label="Drawing tools"
        {...(isTool(active) ? { value: active } : {})}
        onValueChange={(type) => api.setActiveTool({ type })}
      >
        {TOOLS.map(({ type, label, icon: Icon }) => (
          <Tooltip key={type} label={label}>
            <SegmentedItem value={type} aria-label={label}>
              {/* the icon's box sizes the item: 44 by 44 px for a finger */}
              <span className="flex items-center justify-center pointer-coarse:h-(--basalt-hit) pointer-coarse:w-5">
                <Icon />
              </span>
            </SegmentedItem>
          </Tooltip>
        ))}
      </Segmented>
    </ControlHome>
  )
}
