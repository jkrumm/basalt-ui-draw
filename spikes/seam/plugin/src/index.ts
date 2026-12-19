import { Elysia, t } from 'elysia'

export interface DrawRoutesOptions {
  workspaceFor: (request: Request) => { name: string }
}

// The three routes stand for the real set (draw-core-routes). Elysia 2 takes the hook before the handler.
export function drawRoutes(options: DrawRoutesOptions) {
  return new Elysia({ prefix: '/api' })
    .get(
      '/drawings',
      {
        detail: { tags: ['draw'] },
        response: t.Object({ drawings: t.Array(t.Object({ id: t.String(), rev: t.String() })) }),
      },
      ({ request }) => {
        options.workspaceFor(request)
        return { drawings: [{ id: 'a.excalidraw', rev: '1' }] }
      },
    )
    .put(
      '/drawing',
      {
        detail: { tags: ['draw'] },
        query: t.Object({ id: t.String(), base: t.String() }),
        body: t.Object({ doc: t.Unknown() }),
        response: {
          200: t.Object({ rev: t.String() }),
          409: t.Object({ rev: t.String(), conflict: t.Literal(true) }),
        },
      },
      ({ request, query, status }) => {
        options.workspaceFor(request)
        if (query.base === 'stale') return status(409, { rev: '2', conflict: true as const })
        return { rev: '2' }
      },
    )
    .get(
      '/watch',
      { detail: { tags: ['draw'] }, response: t.String() },
      async function* ({ request }) {
        options.workspaceFor(request)
        yield 'event: change\ndata: {}\n\n'
      },
    )
}

export type DrawRoutes = ReturnType<typeof drawRoutes>
