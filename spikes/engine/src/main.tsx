import { createRoot } from 'react-dom/client'
import './styles.css'
import { installSpike } from './host'

const spike = installSpike({ css: 'layered' })

createRoot(document.getElementById('root')!).render(
  <main className="mx-auto flex h-screen max-w-3xl flex-col gap-4 p-8">
    <h1 className="text-xl font-semibold">Engine spike</h1>
    <p className="text-sm text-[var(--basalt-ink-muted)]">A basalt-ui page with Tailwind 4. The editor loads on demand.</p>
    <button
      id="open"
      type="button"
      className="w-fit rounded-md border border-[var(--basalt-hairline)] px-3 py-1 text-sm"
      onClick={() => void spike.open()}
    >
      Open editor
    </button>
  </main>,
)
