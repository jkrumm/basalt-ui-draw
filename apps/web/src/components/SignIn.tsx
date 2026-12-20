/**
 * The way into an account: the dialog behind the shell's "Sign in" row, and the words for a callback that failed.
 */
import { useMutation } from '@tanstack/react-query'
import { Alert } from 'basalt-ui/ui/alert'
import { Button } from 'basalt-ui/ui/button'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { LogIn } from 'lucide-react'
import { authClient } from '../lib/auth-client'
import { useHosted } from '../lib/hosted'
import { LegalLinks } from './LegalLinks'

/** Our words for Better Auth's `?error=` code; the URL's own description is anyone's to write and is not shown. */
export function callbackError(search: string): string | undefined {
  const code = new URLSearchParams(search).get('error')
  if (code === null) return undefined
  if (code === 'not_allowed') return 'This GitHub account is not on the allowlist.'
  if (code === 'access_denied') return 'The sign-in was cancelled.'
  return 'The sign-in failed. Try again.'
}

/** Sends the browser to GitHub; it comes back to this page, a refusal included. */
export async function continueWithGitHub(): Promise<void> {
  const { error } = await authClient.signIn.social({
    provider: 'github',
    callbackURL: window.location.pathname,
    errorCallbackURL: window.location.pathname,
  })
  if (error) throw new Error(error.message ?? 'The sign-in failed. Try again.')
}

export interface SignInDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Why the last try did not sign anyone in */
  error?: string | undefined
  /** Resolves `false` to stay: the page has changes it could not save */
  beforeLeave?: () => Promise<boolean>
}

export function SignInDialog({ open, onOpenChange, error, beforeLeave }: SignInDialogProps) {
  const config = useHosted()
  const signIn = useMutation({
    mutationFn: async () => {
      if (beforeLeave !== undefined && !(await beforeLeave())) return
      await continueWithGitHub()
    },
  })
  if (!config.hosted) return null
  const shown = signIn.error?.message ?? error
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Sign in"
        description="Keep your drawings in an account and open them on any device."
        size="sm"
      >
        <div className="flex flex-col gap-3">
          {shown !== undefined && <Alert tone="bad">{shown}</Alert>}
          <Button variant="primary" disabled={signIn.isPending} onClick={() => signIn.mutate()}>
            <LogIn />
            Continue with GitHub
          </Button>
          {config.signup === 'allowlist' && (
            <p className="text-sm text-muted-foreground">Sign-in is invite only for now.</p>
          )}
          {config.privacyUrl !== undefined && (
            <p className="text-sm text-muted-foreground">
              By signing in you accept the privacy notice.
            </p>
          )}
          <LegalLinks />
        </div>
      </DialogContent>
    </Dialog>
  )
}
