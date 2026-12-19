// The shipped templates as a menu: the host puts it beside its New button and saves the document it is handed.

import { Button } from 'basalt-ui/ui/button'
import { Menu, MenuContent, MenuItem, MenuTrigger } from 'basalt-ui/ui/menu'
import { LayoutTemplate } from 'lucide-react'
import type { ReactElement } from 'react'
import type { DrawingFile } from '../../core/index.js'
import data from './templates.json' with { type: 'json' }

export interface Template {
  name: string
  doc: DrawingFile
}

export const TEMPLATES = data as unknown as readonly Template[]

export interface TemplateMenuProps {
  /** Called with a copy of the template's drawing, so the host may change it. */
  onPick: (doc: DrawingFile, name: string) => void
}

export function TemplateMenu({ onPick }: TemplateMenuProps): ReactElement {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="secondary" />}>
        <LayoutTemplate />
        Templates
      </MenuTrigger>
      <MenuContent>
        {TEMPLATES.map(({ name, doc }) => (
          <MenuItem key={name} onClick={() => onPick(structuredClone(doc), name)}>
            {name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  )
}
