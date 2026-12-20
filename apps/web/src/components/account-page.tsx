/**
 * The account of the signed-in user: what it keeps against its limits, its access tokens, its published links, and
 * its removal. The page
 * plan is docs/design/account.md.
 */
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { notify, useControl, useFormat } from 'basalt-ui'
import { FormConfirmRow, FormField, useLocalControl } from 'basalt-ui/controls'
import { shotState } from 'basalt-ui/data'
import { EmptyState, Page, PageBar, Section } from 'basalt-ui/page'
import type { PageAction } from 'basalt-ui/page'
import { DataTable, col, useDataTable } from 'basalt-ui/table'
import { Alert } from 'basalt-ui/ui/alert'
import { Button } from 'basalt-ui/ui/button'
import { CopyButton } from 'basalt-ui/ui/copy-button'
import {
  AlertDialog,
  AlertDialogContent,
  Dialog,
  DialogClose,
  DialogContent,
} from 'basalt-ui/ui/dialog'
import { Field } from 'basalt-ui/ui/field'
import { Input } from 'basalt-ui/ui/input'
import { Meter } from 'basalt-ui/ui/meter'
import { NativeSelect } from 'basalt-ui/ui/native-select'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { authClient } from '../lib/auth-client'
import { createToken, revokeToken, tokensQuery, usageQuery } from '../queries/account'
import type { Scope, Token } from '../queries/account'
import { sessionQuery } from '../queries/session'
import { sharesQuery, stopSharing } from '../queries/share'
import type { Share } from '../queries/share'
import { continueWithGitHub } from './SignIn'

export function AccountPage() {
  const { data: user } = useSuspenseQuery(sessionQuery)
  const [creating, setCreating] = useState(false)
  if (user === null) {
    return (
      <Page>
        <PageBar title="Account" />
        <EmptyState cause="Sign in to see your account." />
      </Page>
    )
  }
  const newToken: PageAction = {
    id: 'new-token',
    label: 'New token',
    icon: Plus,
    primary: true,
    onClick: () => setCreating(true),
  }
  return (
    <Page>
      <PageBar title="Account" actions={[newToken]} />
      <Section title="Usage">
        <UsageFigures />
      </Section>
      <Section title="Access tokens">
        <Tokens onNewToken={() => setCreating(true)} />
      </Section>
      <Section title="Published links">
        <PublishedLinks />
      </Section>
      <Section title="Delete account">
        <DeleteAccount login={user.login} />
      </Section>
      {creating && <NewTokenDialog onClose={() => setCreating(false)} />}
    </Page>
  )
}

function UsageFigures() {
  const f = useFormat()
  const usage = shotState(useQuery(usageQuery))
  if (usage.isPending) return <Skeleton height={64} aria-busy="true" />
  if (usage.isError) {
    return (
      <EmptyState
        tier="section"
        bare
        cause={usage.error?.message ?? 'The usage did not load.'}
        action={{ label: 'Retry', onClick: () => void usage.refetch() }}
      />
    )
  }
  const { drawings, bytes, limits } = usage.data
  const figures = [
    {
      id: 'drawings',
      text: `${f.number(drawings)} of ${f.number(limits.drawings)} drawings`,
      value: drawings,
      max: limits.drawings,
    },
    {
      id: 'storage',
      text: `${f.bytes(bytes)} of ${f.bytes(limits.bytes)} storage`,
      value: bytes,
      max: limits.bytes,
    },
  ]
  return (
    <div className="flex max-w-sm flex-col gap-4">
      {figures.map((figure) => (
        <div key={figure.id} className="flex flex-col gap-1">
          <p className="text-sm">{figure.text}</p>
          <Meter bare value={figure.value} max={figure.max} sentence={figure.text} />
        </div>
      ))}
    </div>
  )
}

const column = col<Token>()

function Tokens({ onNewToken }: { onNewToken: () => void }) {
  const queryClient = useQueryClient()
  const tokens = shotState(useQuery(tokensQuery))
  const [revoking, setRevoking] = useState<Token | null>(null)
  const revoke = useMutation({
    mutationFn: revokeToken,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tokensQuery.queryKey }),
    onError: (error) => void notify('error', { message: error.message }),
  })
  const table = useDataTable({
    id: 'account-tokens',
    label: 'Access tokens',
    columns: [
      column.entity('name', { header: 'Name' }),
      column.text('scope', { header: 'Scope', labels: { read: 'Read', write: 'Read and write' } }),
      column.text('prefix', { header: 'Starts with', quiet: true }),
      column.relativeTime('createdAt', { header: 'Created' }),
      column.relativeTime('lastUsedAt', { header: 'Last used' }),
      column.actions([{ id: 'revoke', label: 'Revoke', run: (row: Token) => setRevoking(row) }]),
    ],
    data: tokens.data,
    phase: tokens,
    getRowId: (row) => row.id,
    mode: { kind: 'client' },
    empty: {
      cause: 'No token yet. A token lets the command line or a script reach your drawings.',
      action: { label: 'New token', onClick: onNewToken },
    },
  })
  return (
    <>
      <DataTable table={table} />
      <ConfirmRevoke
        open={revoking !== null}
        title={`Revoke "${revoking?.name ?? ''}"?`}
        description={
          revoking?.scope === 'write'
            ? 'Whatever uses this token stops working at once. Published links stay live, also those it made: revoke them under Published links.'
            : 'Whatever uses this token stops working at once.'
        }
        onConfirm={() => revoking !== null && revoke.mutate(revoking.id)}
        onClose={() => setRevoking(null)}
      />
    </>
  )
}

function ConfirmRevoke({
  open,
  title,
  description,
  onConfirm,
  onClose,
}: {
  open: boolean
  title: string
  description: string
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <AlertDialogContent title={title} description={description}>
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose render={<Button variant="secondary" />}>Cancel</DialogClose>
          <DialogClose render={<Button variant="danger" onClick={onConfirm} />}>
            <Trash2 />
            Revoke
          </DialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

type PublishedLink = Share & { name: string }

/** The drawing's path without the extension: two drawings of one name sit in two folders. */
const named = (shares: Share[]): PublishedLink[] =>
  shares.map((share) => ({ ...share, name: share.drawingId.replace(/\.excalidraw$/, '') }))

const linkColumn = col<PublishedLink>()

function PublishedLinks() {
  const queryClient = useQueryClient()
  const links = shotState(useQuery({ ...sharesQuery, select: named }))
  const [revoking, setRevoking] = useState<PublishedLink | null>(null)
  const revoke = useMutation({
    mutationFn: stopSharing,
    // A failed revoke refetches too: the link may already be gone.
    onSettled: () => queryClient.invalidateQueries({ queryKey: sharesQuery.queryKey }),
    onError: (error) => void notify('error', { message: error.message }),
  })
  const table = useDataTable({
    id: 'account-links',
    label: 'Published links',
    columns: [
      linkColumn.entity('name', { header: 'Drawing' }),
      linkColumn.link('url', { header: 'Link', label: () => 'Open' }),
      linkColumn.relativeTime('updatedAt', { header: 'Published' }),
      linkColumn.actions([
        { id: 'revoke', label: 'Revoke', run: (row: PublishedLink) => setRevoking(row) },
      ]),
    ],
    data: links.data,
    phase: links,
    getRowId: (row) => row.id,
    mode: { kind: 'client' },
    empty: { cause: 'No published link. Open a drawing and use Share to make one.' },
  })
  return (
    <>
      <DataTable table={table} />
      <ConfirmRevoke
        open={revoking !== null}
        title={`Revoke the link to "${revoking?.name ?? ''}"?`}
        description="The link stops working at once. Publishing the drawing again makes a new one."
        onConfirm={() => revoking !== null && revoke.mutate(revoking.id)}
        onClose={() => setRevoking(null)}
      />
    </>
  )
}

const SCOPES = [
  { value: 'read', label: 'Read' },
  { value: 'write', label: 'Read and write' },
] as const

function NewTokenDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const scope = useLocalControl<Scope>('read')
  const [chosen] = useControl(scope)
  const create = useMutation({
    mutationFn: createToken,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tokensQuery.queryKey }),
  })
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name')
    if (typeof name === 'string' && name.trim() !== '')
      create.mutate({ name: name.trim(), scope: chosen })
  }
  const secret = create.data
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title={secret === undefined ? 'New token' : 'Your new token'} size="sm">
        {secret === undefined ? (
          <form className="flex flex-col gap-4" onSubmit={submit}>
            {create.isError && <Alert tone="bad">{create.error.message}</Alert>}
            <Field label="Name">
              <Input name="name" autoComplete="off" maxLength={60} required />
            </Field>
            <FormField label="Scope" control={scope}>
              {(bind) => (
                <NativeSelect
                  {...bind}
                  options={SCOPES}
                  onValueChange={(value) =>
                    bind.onValueChange(value === 'write' ? 'write' : 'read')
                  }
                />
              )}
            </FormField>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              <Plus />
              Create token
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Input readOnly value={secret} aria-label="Token" />
              <CopyButton value={secret} label="Copy token" />
            </div>
            <p className="text-sm text-muted-foreground">You will not see this again.</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Better Auth deletes an account only within a day of its sign-in (`freshAge` on the server). */
const STALE_SESSION = 'SESSION_EXPIRED'

function DeleteAccount({ login }: { login: string }) {
  const [open, setOpen] = useState(false)
  const remove = useMutation({
    mutationFn: async (): Promise<'deleted' | 'stale'> => {
      const { error } = await authClient.deleteUser()
      if (error?.code === STALE_SESSION) return 'stale'
      if (error) throw new Error(error.message ?? 'The account was not deleted. Try again.')
      return 'deleted'
    },
    onSuccess: (result) => {
      if (result === 'deleted') window.location.assign('/')
    },
  })
  const signInAgain = useMutation({
    mutationFn: continueWithGitHub,
    onError: (error) => void notify('error', { message: error.message }),
  })
  return (
    <>
      <div className="flex flex-col items-start gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">
          Removes your drawings, tokens and published links. Drawings kept in this browser stay.
        </p>
        <Button variant="danger" onClick={() => setOpen(true)}>
          <Trash2 />
          Delete account
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Delete your account?" description="This cannot be undone." size="sm">
          <div className="flex flex-col gap-3">
            {remove.isError && <Alert tone="bad">{remove.error.message}</Alert>}
            {remove.data === 'stale' ? (
              <>
                <Alert tone="warn">
                  Deleting needs a sign-in from the last 24 hours. Sign in again, then delete.
                </Alert>
                <Button variant="primary" onClick={() => signInAgain.mutate()}>
                  Continue with GitHub
                </Button>
              </>
            ) : (
              <FormConfirmRow
                label={`Type ${login} to confirm`}
                destructive
                confirmText={login}
                actionLabel="Delete account"
                onConfirm={async () => {
                  await remove.mutateAsync().catch(() => undefined)
                }}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
