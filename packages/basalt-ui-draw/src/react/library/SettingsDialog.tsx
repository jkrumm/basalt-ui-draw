// The settings dialog and the menu item that opens it. The item lives in the editor's menu, which unmounts as it
// closes, so the dialog is mounted by the host beside the canvas and the two meet in one small store.

import { FormField } from 'basalt-ui/controls'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { Segmented } from 'basalt-ui/ui/segmented'
import { Switch } from 'basalt-ui/ui/switch'
import { Settings } from 'lucide-react'
import { Suspense, lazy, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { loadEngine } from '../canvas/engine.js'
import { look } from '../theme/look.js'
import type { Look } from '../theme/look.js'
import { GRID_SIZES, useDrawSettings } from './use-draw-settings.js'
import type { GridSize } from './use-draw-settings.js'

let requested = false
const listeners = new Set<() => void>()

function setRequested(next: boolean): void {
  requested = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const isRequested = (): boolean => requested

export interface SettingsDialogProps {
  /** Without it the dialog opens from `SettingsMenuItem`. */
  open?: boolean | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
}

/** Default style, grid and snap. Mount it once beside the canvas, inside the `DrawProvider`. */
export function SettingsDialog(props: SettingsDialogProps): ReactElement {
  const fromMenu = useSyncExternalStore(subscribe, isRequested, isRequested)
  const open = props.open ?? fromMenu
  const change = (next: boolean): void => {
    setRequested(next)
    props.onOpenChange?.(next)
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent title="Canvas settings" description="Kept on this device." size="sm">
        <SettingsForm />
      </DialogContent>
    </Dialog>
  )
}

const LOOKS: readonly { value: Look; label: string }[] = [
  { value: 'clean', label: 'Clean' },
  { value: 'hand-drawn', label: 'Hand-drawn' },
]

const SIZES = GRID_SIZES.map((size) => ({ value: String(size), label: String(size) }))

/** One setting as the handle a `FormField` reads and writes. */
const controlOf = <T,>(value: T, set: (next: T) => void) => ({
  useValue: () => [value, set] as const,
})

function SettingsForm(): ReactElement {
  const { settings, update } = useDrawSettings()
  return (
    <div className="flex flex-col gap-3">
      <FormField label="Default style" control={look}>
        {(bind) => <Segmented<Look> {...bind} options={LOOKS} />}
      </FormField>
      <FormField
        label="Grid"
        layout="row"
        control={controlOf(settings.grid, (grid) => update({ grid }))}
      >
        {(bind) => <Switch {...bind} />}
      </FormField>
      <FormField
        label="Grid size"
        control={controlOf(String(settings.gridSize), (size) =>
          update({ gridSize: Number(size) as GridSize }),
        )}
      >
        {(bind) => <Segmented<string> {...bind} options={SIZES} />}
      </FormField>
      <FormField
        label="Snap to objects"
        layout="row"
        control={controlOf(settings.snap, (snap) => update({ snap }))}
      >
        {(bind) => <Switch {...bind} />}
      </FormField>
    </div>
  )
}

// A menu item is an element of the editor's own MainMenu, which is loaded with the editor and never before.
const MenuItem = lazy(async () => {
  const { MainMenu } = await loadEngine()
  const Item = (): ReactElement => (
    <MainMenu.Item icon={<Settings />} onSelect={() => setRequested(true)}>
      Canvas settings
    </MainMenu.Item>
  )
  return { default: Item }
})

/** The menu item that opens `SettingsDialog`, for the chrome's `menuExtra`. */
export function SettingsMenuItem(): ReactElement {
  return (
    <Suspense fallback={null}>
      <MenuItem />
    </Suspense>
  )
}
