import { StrictMode, Suspense, lazy, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DrawCanvas } from '../../../src/react/DrawCanvas.tsx'
import './parts.ts'
import './styles.css'

type View = 'home' | 'canvas'

const Document = lazy(() => import('./document.tsx'))
const Files = lazy(() => import('./files.tsx'))
const History = lazy(() => import('./history.tsx'))

const Library = lazy(() => import('./library.tsx'))
const Plugin = lazy(() => import('./plugin.tsx'))

const exposeApi = (api: unknown): void => {
  Object.assign(window, { canvasApi: api })
}

const params = new URLSearchParams(location.search)

// A host's menu item is an element of the editor's own MainMenu, which a host imports lazily as the canvas does.
const HostItem = lazy(async () => {
  const { MainMenu } = await import('@excalidraw/excalidraw')
  return {
    default: () => (
      <MainMenu.Item onSelect={() => Object.assign(window, { hostItemRan: true })}>
        Host item
      </MainMenu.Item>
    ),
  }
})

const chrome = params.has('chrome')
  ? params.has('extras')
    ? {
        menuExtra: (
          <Suspense fallback={null}>
            <HostItem />
          </Suspense>
        ),
        topRightExtra: <span data-testid="host-top-right">Host top right</span>,
        footerExtra: <span data-testid="host-footer">Host footer</span>,
      }
    : {}
  : undefined

function Bare() {
  return (
    <div className="fixed inset-0">
      <DrawCanvas onApi={exposeApi} chrome={chrome} />
    </div>
  )
}

function Host() {
  const [view, setView] = useState<View>(params.get('view') === 'canvas' ? 'canvas' : 'home')
  return (
    <main className="flex h-screen flex-col gap-4 p-8">
      <nav className="flex gap-2">
        <button id="home" type="button" onClick={() => setView('home')}>
          Home
        </button>
        <button id="canvas" type="button" onClick={() => setView('canvas')}>
          Canvas
        </button>
      </nav>
      {view === 'home' ? (
        <p>A route that does not mount the canvas.</p>
      ) : (
        <div className="min-h-0 flex-1">
          <DrawCanvas onApi={exposeApi} chrome={chrome} />
        </div>
      )}
    </main>
  )
}

function Root() {
  if (params.has('files')) {
    return (
      <Suspense>
        <Files />
      </Suspense>
    )
  }
  if (params.has('library')) {
    return (
      <Suspense>
        <Library />
      </Suspense>
    )
  }
  if (params.has('history')) {
    return (
      <Suspense>
        <History />
      </Suspense>
    )
  }
  if (params.has('plugin')) {
    return (
      <Suspense>
        <Plugin />
      </Suspense>
    )
  }
  if (params.has('document')) {
    return (
      <Suspense>
        <Document />
      </Suspense>
    )
  }
  return params.has('bare') ? <Bare /> : <Host />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
