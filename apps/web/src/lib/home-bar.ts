/**
 * The home page's controls as the handles a page bar binds. `useDrawHomeControls()` owns the values (the filter in
 * the draw session, the sort and the view on the device); each handle here is a window on one of them, so the bar
 * and the page read one value. The handles are made once and follow the hook's value on every render.
 */
import { externalField } from 'basalt-ui'
import type { ControlHandle, PlainStore } from 'basalt-ui'
import { useDrawHomeControls } from 'basalt-ui-draw/react'
import type { DrawHomeControls } from 'basalt-ui-draw/react'
import { useEffect, useState } from 'react'

interface Window<T> extends PlainStore<T> {
  /** Takes the hook's value and writer of this render; the bar re-renders when the value moved. */
  follow(value: T, write: (next: T) => void): void
}

function windowOn<T>(initial: T, write: (next: T) => void): Window<T> {
  let current = initial
  let writer = write
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set: (next) => writer(next),
    subscribe(onChange) {
      listeners.add(onChange)
      return () => void listeners.delete(onChange)
    },
    follow(value, nextWriter) {
      writer = nextWriter
      if (Object.is(value, current)) return
      current = value
      for (const listener of listeners) listener()
    },
  }
}

interface Bound<T> {
  handle: ControlHandle<T>
  follow: Window<T>['follow']
}

function bind<T>(options: {
  key: string
  kind: 'string' | 'enum'
  fallback: T
  value: T
  write: (next: T) => void
  options?: readonly { value: T; label: string }[]
}): Bound<T> {
  const { value, write, ...field } = options
  const store = windowOn(value, write)
  return { handle: externalField(store, field), follow: store.follow }
}

export interface HomeBar {
  filter: ControlHandle<string>
  sort: ControlHandle<DrawHomeControls['sort']>
  view: ControlHandle<DrawHomeControls['view']>
  controls: DrawHomeControls
}

/** The handles of the home's page bar, over `useDrawHomeControls()`. */
export function useHomeBar(): HomeBar {
  const controls = useDrawHomeControls()
  const [bound] = useState(() => ({
    filter: bind({
      key: 'draw:home:filter',
      kind: 'string',
      fallback: '',
      value: controls.query,
      write: controls.setQuery,
    }),
    sort: bind({
      key: 'draw:home:sort',
      kind: 'enum',
      fallback: 'modified' as DrawHomeControls['sort'],
      value: controls.sort,
      write: controls.setSort,
      options: [
        { value: 'modified', label: 'Modified' },
        { value: 'name', label: 'Name' },
      ],
    }),
    view: bind({
      key: 'draw:home:view',
      kind: 'enum',
      fallback: 'grid' as DrawHomeControls['view'],
      value: controls.view,
      write: controls.setView,
      options: [
        { value: 'grid', label: 'Grid' },
        { value: 'list', label: 'List' },
      ],
    }),
  }))
  useEffect(() => {
    bound.filter.follow(controls.query, controls.setQuery)
    bound.sort.follow(controls.sort, controls.setSort)
    bound.view.follow(controls.view, controls.setView)
  })
  return { filter: bound.filter.handle, sort: bound.sort.handle, view: bound.view.handle, controls }
}
