/**
 * A published drawing, for anyone with the link: read only, no sign-in, and a way to report it. The scene is someone
 * else's, so it embeds nothing from another site.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, linkOptions, useParams } from '@tanstack/react-router'
import { notify } from 'basalt-ui'
import { EmptyState, Page, PageBar, QueryState } from 'basalt-ui/page'
import type { PageAction } from 'basalt-ui/page'
import { navTarget } from 'basalt-ui/router'
import { Button } from 'basalt-ui/ui/button'
import { Dialog, DialogContent } from 'basalt-ui/ui/dialog'
import { Field } from 'basalt-ui/ui/field'
import { Skeleton } from 'basalt-ui/ui/skeleton'
import { Textarea } from 'basalt-ui/ui/textarea'
import { DrawCanvas } from 'basalt-ui-draw/react'
import { Flag, PenLine } from 'lucide-react'
import { useState } from 'react'
import type { ComponentProps } from 'react'
import { report, snapshotQuery } from '../queries/share'

const HOME = navTarget(linkOptions({ to: '/' }))

function ReportForm({ shareId, onSent }: { shareId: string; onSent: () => void }) {
  const [reason, setReason] = useState('')
  const sending = useMutation({
    mutationFn: () => report(shareId, reason.trim()),
    onSuccess: () => {
      notify('success', { message: 'Report sent' })
      onSent()
    },
    onError: (error) => void notify('error', { message: error.message }),
  })
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        sending.mutate()
      }}
    >
      <Field label="What is wrong?">
        <Textarea value={reason} onValueChange={setReason} maxLength={500} rows={4} />
      </Field>
      <Button type="submit" variant="primary" disabled={reason.trim() === '' || sending.isPending}>
        <Flag />
        Send report
      </Button>
    </form>
  )
}

function SharedDrawing({ id }: { id: string }) {
  const snapshot = useQuery(snapshotQuery(id))
  const [reporting, setReporting] = useState(false)
  const openDraw: PageAction = { id: 'open-draw', label: 'Open Draw', icon: PenLine, href: HOME }
  const reportIt: PageAction = {
    id: 'report',
    label: 'Report',
    icon: Flag,
    onClick: () => setReporting(true),
  }

  return (
    <Page fill>
      <meta name="robots" content="noindex" />
      <meta name="referrer" content="no-referrer" />
      <PageBar
        title={snapshot.data?.title || 'Shared drawing'}
        actions={snapshot.data ? [reportIt, openDraw] : [openDraw]}
      />
      {/* a grid stretches the query's wrapper, so the canvas keeps its full height */}
      <div className="grid h-full min-h-0">
        <QueryState
          // no detail under the title: a visitor has no use for the server's words
          phase={{ ...snapshot, error: null }}
          label="the drawing"
          skeleton={<Skeleton height="100%" aria-busy="true" />}
        >
          {snapshot.data === null ? (
            <EmptyState cause="This link is not available." />
          ) : (
            snapshot.data !== undefined && (
              <DrawCanvas
                className="h-full"
                // the file's own elements, appState and files: the editor restores what an older file lacks
                initialData={snapshot.data.scene as unknown as DrawCanvasData}
                excalidrawProps={{ viewModeEnabled: true, validateEmbeddable: false }}
                chrome={{}}
              />
            )
          )}
        </QueryState>
      </div>
      <Dialog open={reporting} onOpenChange={setReporting}>
        <DialogContent title="Report this drawing" size="sm">
          <ReportForm shareId={id} onSent={() => setReporting(false)} />
        </DialogContent>
      </Dialog>
    </Page>
  )
}

type DrawCanvasData = ComponentProps<typeof DrawCanvas>['initialData']

function ShareRoute() {
  const { share } = useParams({ from: '/s/$share' })
  return <SharedDrawing key={share} id={share} />
}

export const Route = createFileRoute('/s/$share')({ component: ShareRoute })
