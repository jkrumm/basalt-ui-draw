/**
 * The app's one navigation declaration: `AppShell nav={NAV}` draws the rail, the phone's bar and the
 * breadcrumb from it. A leaf module: it imports neither `routeTree.gen` nor a route file.
 */
import { linkOptions } from '@tanstack/react-router'
import { defineNav } from 'basalt-ui/router'
import { Clock, Pencil, Star, Trash2, User } from 'lucide-react'

export const NAV = defineNav({
  sections: [
    {
      id: 'draw',
      label: 'Draw',
      items: [
        {
          id: 'drawings',
          label: 'Drawings',
          icon: Pencil,
          exact: true,
          mobile: 'slot',
          link: linkOptions({ to: '/' }),
        },
        {
          id: 'recent',
          label: 'Recent',
          icon: Clock,
          exact: true,
          mobile: 'slot',
          link: linkOptions({ to: '/recent' }),
        },
        {
          id: 'favorites',
          label: 'Favorites',
          icon: Star,
          exact: true,
          mobile: 'slot',
          link: linkOptions({ to: '/favorites' }),
        },
        {
          id: 'trash',
          label: 'Trash',
          icon: Trash2,
          exact: true,
          mobile: 'slot',
          link: linkOptions({ to: '/trash' }),
        },
        {
          // hidden while signed out (routes/__root.tsx)
          id: 'account',
          label: 'Account',
          icon: User,
          exact: true,
          link: linkOptions({ to: '/account' }),
        },
      ],
    },
  ],
})
