import { useNavigate } from '@tanstack/react-router'
import { Page } from 'basalt-ui/page'
import { DrawHome } from 'basalt-ui-draw/react'
import type { DrawHomeView } from 'basalt-ui-draw/react'

/** The home page of one view: a chosen drawing opens at `/d/<id>`. */
export function HomePage({ view }: { view: DrawHomeView }) {
  const navigate = useNavigate()
  return (
    <Page>
      <DrawHome view={view} onOpen={(id) => void navigate({ to: '/d/$id', params: { id } })} />
    </Page>
  )
}
