// The open drawings as tabs over the one the route shows. The route is the truth of which drawing that is: the
// strip asks the host to navigate and never does it itself. A tab whose drawing left the workspace stays, struck
// through, until the reader restores or closes it. A tab closes once what was drawn in it is saved; only a drawing gone
// for good, which takes no save, closes with a toast that its last changes were lost.

import { notify, useControl } from 'basalt-ui'
import type { StorageLike } from 'basalt-ui'
import { cn } from 'basalt-ui/core/cn'
import { Alert } from 'basalt-ui/ui/alert'
import { Button } from 'basalt-ui/ui/button'
import { DocumentTabs } from 'basalt-ui/ui/document-tabs'
import { Undo2, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { DrawingId } from '../core/index.js'
import { subscribeDrawEvents, useDrawActions, useDrawList } from './actions.js'
import { useDraw } from './DrawProvider.js'
import { dropDocument } from './save/documents.js'
import { closeTab, moveTab, openTab, pinTab, tabsStore } from './tabs/tab-state.js'
import { displayName } from './tree-model.js'

export interface DrawTabsProps {
  /** The drawing the route shows; it gets a tab. Absent where the route shows none. */
  activeId?: DrawingId | undefined
  /** The host navigates to `id`; `null` when the last tab closed and there is no drawing to show. */
  onActiveChange: (id: DrawingId | null) => void
  className?: string | undefined
}

/** Why a tab's drawing is not in the workspace: it can be restored, or it cannot. */
type Gone = 'trashed' | 'missing'

/** The open tabs whose drawing is not there. A listing may be older than a new drawing, so it is asked again. */
function useGone(open: readonly DrawingId[]): ReadonlyMap<DrawingId, Gone> {
  const { workspace } = useDraw()
  const { listing } = useDrawList()
  const [found, setFound] = useState<ReadonlyMap<DrawingId, Gone>>(new Map())
  const listed = new Set(listing?.drawings.map((entry) => entry.id))
  const absent = listing === null ? [] : open.filter((id) => !listed.has(id))
  const key = JSON.stringify(absent)

  useEffect(() => {
    const ids = JSON.parse(key) as DrawingId[]
    if (ids.length === 0) return
    let live = true
    void Promise.all([workspace.list(), workspace.list({ trash: true })]).then(
      ([now, trash]) => {
        if (!live) return
        const present = new Set(now.drawings.map((entry) => entry.id))
        const trashed = new Set(trash.drawings.map((entry) => entry.id))
        setFound(
          new Map(
            ids
              .filter((id) => !present.has(id))
              .map((id) => [id, trashed.has(id) ? 'trashed' : 'missing']),
          ),
        )
      },
      // the next listing asks again
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [workspace, key, listing])

  return new Map([...found].filter(([id]) => absent.includes(id)))
}

export function DrawTabs(props: DrawTabsProps): ReactElement | null {
  const { activeId, onActiveChange, className } = props
  const { storage, session } = useDraw()
  const { restore } = useDrawActions()
  const store = tabsStore(storage)
  const [{ open, pinned, closed }] = useControl(store)
  const gone = useGone(open)
  const reopen = reopenAction({ storage, onActiveChange })
  /** The shown drawing for a handler that waited for a save: the reader may have switched meanwhile. */
  const shown = useRef(activeId)

  useEffect(() => {
    shown.current = activeId
  }, [activeId])

  useEffect(() => {
    if (activeId !== undefined) store.set((state) => openTab(state, activeId))
  }, [activeId, store])

  const followMove = useEffectEvent((from: DrawingId, to: DrawingId) => {
    if (from === activeId) onActiveChange(to)
  })

  useEffect(
    () =>
      subscribeDrawEvents((event) => {
        if (event.type === 'moved') followMove(event.from, event.to)
      }),
    [],
  )

  /** Saves what is unsaved in an open editor of `id`; `false` when the tab has to stay. */
  async function saved(id: DrawingId): Promise<boolean> {
    const drawing = session.documents.get(id)
    if (drawing === undefined || drawing.getState().kind === 'saved') return true
    await drawing.flush()
    if (drawing.getState().kind === 'saved') return true
    // a drawing gone for good takes no save, so its tab closes and says what that costs; a trashed one can be restored
    const lost = gone.get(id) === 'missing'
    notify('error', {
      key: `draw-tab:${id}`,
      message: lost
        ? `The last changes to “${displayName(id)}” were not saved: it is no longer there`
        : `“${displayName(id)}” is not saved, so its tab stays open`,
    })
    if (lost) dropDocument(session.documents, id)
    return lost
  }

  async function close(ids: readonly DrawingId[], then?: DrawingId): Promise<void> {
    const results = await Promise.all(ids.map(saved))
    const closing = ids.filter((_, index) => results[index])
    let state = store.get()
    // a drawing that is missing for good is not offered again
    for (const id of closing) state = closeTab(state, id, gone.get(id) !== 'missing')
    store.set(state)
    if (shown.current !== undefined && closing.includes(shown.current)) {
      onActiveChange(then ?? state.active)
    }
  }

  // with every tab closed the strip stays while a closed one can be reopened from its list menu
  if (open.length === 0 && closed.length === 0) return null
  const shownGone = activeId === undefined ? undefined : gone.get(activeId)

  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)}>
      <DocumentTabs
        label="Open drawings"
        activeId={activeId ?? ''}
        tabs={open.map((id) => ({
          id,
          label: displayName(id),
          pinned: pinned.includes(id),
          removed: gone.has(id),
          ...(gone.get(id) === 'trashed' && {
            actions: [
              { id: 'restore', label: 'Restore', icon: Undo2, run: () => void restore([id]) },
            ],
          }),
        }))}
        menuActions={[reopen]}
        onSelect={(id) => {
          if (id !== activeId) onActiveChange(id)
        }}
        onClose={(id) => void close([id])}
        onCloseOthers={(keep) =>
          void close(
            open.filter((id) => id !== keep && !pinned.includes(id)),
            keep,
          )
        }
        onMove={({ id, to }) => store.set((state) => moveTab(state, id, to))}
        onPin={(id, pin) => store.set((state) => pinTab(state, id, pin))}
      />
      {activeId !== undefined && shownGone !== undefined && (
        <Alert tone="warn">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              “{displayName(activeId)}”{' '}
              {shownGone === 'trashed' ? 'is in the trash' : 'is no longer there'}
            </span>
            {shownGone === 'trashed' && (
              <Button size="sm" onClick={() => void restore([activeId])}>
                <Undo2 aria-hidden />
                Restore
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => void close([activeId])}>
              <X aria-hidden />
              Close tab
            </Button>
          </div>
        </Alert>
      )}
    </div>
  )
}

/**
 * Gives `id` a tab and marks it shown, for a host that opens a drawing where no `DrawTabs` is mounted. Call it
 * under a `DrawProvider`, whose storage the tabs then use.
 */
export function openDrawTab(id: DrawingId): void {
  tabsStore().set((state) => openTab(state, id))
}

/** Reopens the drawing closed last: the strip's list-menu item and the palette command are this one action. */
function reopenAction(options: {
  storage?: StorageLike | undefined
  onActiveChange: (id: DrawingId) => void
}) {
  const { storage, onActiveChange } = options
  return {
    id: 'draw.reopen-tab',
    label: 'Reopen closed tab',
    enabled: (): boolean => tabsStore(storage).get().closed.length > 0,
    run(): void {
      const store = tabsStore(storage)
      const id = store.get().closed[0]
      if (id === undefined) return
      store.set((state) => openTab(state, id))
      onActiveChange(id)
    },
  }
}

/**
 * The command of the tabs, to spread into the host's `defineCommands`, which lists it in the palette. It is built
 * beside the provider, so it takes the provider's `storage` and the same `onActiveChange` as `DrawTabs`.
 */
export function drawTabCommands(options: {
  storage?: StorageLike | undefined
  onActiveChange: (id: DrawingId) => void
}) {
  const { label, enabled, run } = reopenAction(options)
  return { 'draw.reopen-tab': { label, group: 'Drawings', enabled, run } }
}
