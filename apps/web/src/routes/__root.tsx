/**
 * The root route: the shell around every page. `NAV` draws the rail, the phone's bar and the breadcrumb; the
 * search box and the drawing tree sit in the rail, and the shell's search row opens the command palette, which
 * searches the drawings too. `DrawProvider` is the one seam of the draw parts: the account's workspace for a
 * signed-in user, else the browser's IndexedDB one. An instance with accounts also gets the shell's account row.
 */
import type { QueryClient } from '@tanstack/react-query'
import { Outlet, createRootRouteWithContext, useNavigate, useParams } from '@tanstack/react-router'
import { notify } from 'basalt-ui'
import { ToastHost } from 'basalt-ui/page'
import { AppShell, CommandPalette, defineCommands } from 'basalt-ui/shell'
import type { Account } from 'basalt-ui/shell'
import {
  DrawProvider,
  defaultHrefFor,
  drawPaletteSource,
  drawTabCommands,
  useDraw,
} from 'basalt-ui-draw/react'
import { useEffect, useState } from 'react'
import { MoveLocalDialog } from '../components/MoveLocalDialog'
import { SignInDialog, callbackError } from '../components/SignIn'
import { accountStorage } from '../lib/account-storage'
import { authClient } from '../lib/auth-client'
import { useHosted } from '../lib/hosted'
import { browserDetails } from '../lib/details'
import { drawSamplePreviewsWhenIdle } from '../lib/sample-previews'
import { localPreviews, localWorkspace, useWorkspace } from '../lib/workspace'
import { NAV } from '../nav'
import { sessionQuery } from '../queries/session'
import type { SessionUser } from '../queries/session'
import { railBlocks } from '../rail'

const localDetails = browserDetails(localWorkspace)

export type RouterContext = { queryClient: QueryClient }

function RootLayout() {
  const { workspace, user } = useWorkspace()
  const [loadedFor] = useState(user?.id)
  const changed = user?.id !== loadedFor
  const [storage] = useState(() =>
    user === null ? undefined : accountStorage(user.id, window.localStorage),
  )

  // Another tab signed out or in: basalt-ui keeps one store per key for the page, so only a fresh page moves them.
  useEffect(() => {
    if (changed) window.location.reload()
  }, [changed])

  const local = workspace === localWorkspace

  // The seeded samples were never saved by an editor, so no save drew them.
  useEffect(() => {
    if (!local) return undefined
    return drawSamplePreviewsWhenIdle(localWorkspace, localPreviews)
  }, [local])

  if (changed) return null
  // only the browser's store has details and previews: the public server keeps none (yet)
  const details = local ? localDetails : undefined
  const previews = local ? localPreviews : undefined
  return (
    <DrawProvider workspace={workspace} storage={storage} details={details} previews={previews}>
      <Shell user={user} />
      <ToastHost />
    </DrawProvider>
  )
}

function Shell({ user }: { user: SessionUser | null }) {
  const { id } = useParams({ strict: false })
  const navigate = useNavigate()
  const { workspace, session, storage } = useDraw()
  const config = useHosted()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [refusal] = useState(() => callbackError(window.location.search))
  const [signingIn, setSigningIn] = useState(refusal !== undefined)
  const open = (next: string): void => void navigate({ to: '/d/$id', params: { id: next } })
  const [commands] = useState(() =>
    defineCommands(drawTabCommands({ storage, onActiveChange: open })),
  )
  const [sources] = useState(() => [drawPaletteSource({ workspace, hrefFor: defaultHrefFor })])

  // The code is read once; a reload or a shared address must not show it again.
  useEffect(() => {
    if (refusal !== undefined) window.history.replaceState(null, '', window.location.pathname)
  }, [refusal])

  /** Leaving for GitHub or signing out would drop a change that is not stored yet. */
  async function saveOpenDrawings(): Promise<boolean> {
    const drawings = [...session.documents.values()]
    await Promise.all(drawings.map((drawing) => drawing.flush()))
    const saved = drawings.every((drawing) => drawing.getState().kind === 'saved')
    if (!saved) notify('error', { message: 'The latest changes are not saved yet.' })
    return saved
  }

  async function signOut(): Promise<void> {
    if (!(await saveOpenDrawings())) return
    const { error } = await authClient.signOut()
    if (error) {
      notify('error', { message: error.message ?? 'The sign-out failed. Try again.' })
      return
    }
    // a fresh page: nothing of the account stays in memory
    window.location.assign('/')
  }

  const account: Account | undefined = !config.hosted
    ? undefined
    : user === null
      ? { status: 'signed-out', onSignIn: () => setSigningIn(true) }
      : {
          status: 'signed-in',
          name: user.name,
          detail: user.login,
          ...(user.image !== undefined && { avatar: user.image }),
          rows: [{ label: 'Account', onClick: () => void navigate({ to: '/account' }) }],
          onSignOut: () => void signOut(),
        }

  return (
    <AppShell
      nav={NAV}
      brand={{ name: 'Draw' }}
      hidden={user === null ? ['account'] : []}
      blocks={railBlocks({
        active: id,
        onOpen: open,
        legal: config.hosted && (config.imprintUrl ?? config.privacyUrl) !== undefined,
      })}
      search={{ onOpen: () => setPaletteOpen(true) }}
      {...(account !== undefined && { account })}
    >
      <Outlet />
      <CommandPalette
        commands={commands}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        sources={sources}
      />
      {user === null ? (
        <SignInDialog
          open={signingIn}
          onOpenChange={setSigningIn}
          error={refusal}
          beforeLeave={saveOpenDrawings}
        />
      ) : (
        <MoveLocalDialog user={user} />
      )}
    </AppShell>
  )
}

export const Route = createRootRouteWithContext<RouterContext>()({
  // Which workspace the drawings are in is settled before the first page reads one.
  loader: ({ context }) => context.queryClient.query({ ...sessionQuery, staleTime: 'static' }),
  component: RootLayout,
})
