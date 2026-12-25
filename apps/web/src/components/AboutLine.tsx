import { useHosted } from '../lib/hosted'
import { useWorkspace } from '../lib/workspace'

/** One line for a visitor of the hosted app: what it is, and the way to its source. Signed in, the drawings are the account's. */
export function AboutLine() {
  const config = useHosted()
  const { user } = useWorkspace()
  if (!config.hosted || user !== null) return null
  return (
    <p className="text-sm text-muted-foreground">
      Excalidraw drawings that stay in your browser.{' '}
      <a className="underline" href="https://basalt-ui.com" rel="noopener">
        Built with Basalt UI
      </a>
      {' · '}
      <a className="underline" href="https://vault.basalt-ui.com" rel="noopener">
        Notes in Vault
      </a>
      {' · '}
      <a className="underline" href="https://github.com/jkrumm/basalt-ui-draw" rel="noopener">
        Source on GitHub
      </a>
    </p>
  )
}
