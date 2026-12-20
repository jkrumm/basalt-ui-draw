import { createFileRoute, useNavigate, useParams } from '@tanstack/react-router'
import { DrawPage } from '../components/draw-page'

function DrawingRoute() {
  const { id } = useParams({ from: '/d/$id' })
  const navigate = useNavigate()
  return (
    <DrawPage
      id={id}
      onOpen={(next) =>
        void (next === null
          ? navigate({ to: '/' })
          : navigate({ to: '/d/$id', params: { id: next } }))
      }
    />
  )
}

export const Route = createFileRoute('/d/$id')({ component: DrawingRoute })
