import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DrawCanvas } from '../../../src/react/DrawCanvas.tsx'
import './styles.css'

type View = 'home' | 'canvas'

const exposeApi = (api: unknown): void => {
  Object.assign(window, { canvasApi: api })
}

function Bare() {
  return (
    <div className="fixed inset-0">
      <DrawCanvas onApi={exposeApi} />
    </div>
  )
}

function Host() {
  const [view, setView] = useState<View>(
    new URLSearchParams(location.search).get('view') === 'canvas' ? 'canvas' : 'home',
  )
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
          <DrawCanvas onApi={exposeApi} />
        </div>
      )}
    </main>
  )
}

const bare = new URLSearchParams(location.search).has('bare')

createRoot(document.getElementById('root')!).render(
  <StrictMode>{bare ? <Bare /> : <Host />}</StrictMode>,
)
