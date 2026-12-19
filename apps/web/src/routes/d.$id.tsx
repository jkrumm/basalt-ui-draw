import { createFileRoute, useParams } from '@tanstack/react-router'
import { Page } from 'basalt-ui/page'
import { DrawDocument, recordOpened } from 'basalt-ui-draw/react'
import { useEffect } from 'react'

function DrawingPage() {
  const { id } = useParams({ from: '/d/$id' })
  useEffect(() => recordOpened(id), [id])
  return (
    <Page fill>
      <DrawDocument key={id} id={id} chrome={{}} className="h-full" />
    </Page>
  )
}

export const Route = createFileRoute('/d/$id')({ component: DrawingPage })
