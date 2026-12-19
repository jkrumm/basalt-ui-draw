import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../components/home-page'

export const Route = createFileRoute('/recent')({ component: () => <HomePage view="recent" /> })
