import { useHosted } from '../lib/hosted'

/** The legal pages this deployment names; nothing when it names none. */
export function LegalLinks() {
  const config = useHosted()
  if (!config.hosted) return null
  const { imprintUrl, privacyUrl } = config
  if (imprintUrl === undefined && privacyUrl === undefined) return null
  return (
    <p className="flex gap-3 text-sm text-muted-foreground">
      {imprintUrl !== undefined && (
        <a className="underline" href={imprintUrl} rel="noopener">
          Imprint
        </a>
      )}
      {privacyUrl !== undefined && (
        <a className="underline" href={privacyUrl} rel="noopener">
          Privacy
        </a>
      )}
    </p>
  )
}
