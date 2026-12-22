// The typebox schemas of every query, body and answer of the routes. They are the OpenAPI contract that typed
// clients and generated CLI verbs read; the handlers check the same rules themselves, so they also run without Elysia.

import { t } from 'elysia'
import type { DrawingFile } from '../core/index.js'

/** An RFC 9457 problem document; `type` is a lower snake code (`not_found`, `conflict`, ...). */
export const Problem = t.Object(
  { type: t.String(), title: t.String(), status: t.Integer(), detail: t.String() },
  { title: 'Problem' },
)

const Element = t.Object(
  {
    id: t.String(),
    type: t.String(),
    x: t.Number(),
    y: t.Number(),
    width: t.Number(),
    height: t.Number(),
    version: t.Number(),
    versionNonce: t.Number(),
    isDeleted: t.Boolean(),
  },
  { additionalProperties: true },
)

/** A `.excalidraw` file (version 2); `validateDrawing` is the full check. */
export const Drawing = t.Unsafe<DrawingFile>(
  t.Object(
    {
      type: t.Literal('excalidraw'),
      version: t.Literal(2),
      source: t.Optional(t.String()),
      elements: t.Array(Element),
      appState: t.Optional(t.Record(t.String(), t.Unknown())),
      files: t.Optional(t.Record(t.String(), t.Unknown())),
    },
    { title: 'Drawing', additionalProperties: true },
  ),
)

export const DrawingProblem = t.Object({ path: t.String(), message: t.String() })

/** 409: the stored drawing, so the client can merge or overwrite. */
export const ConflictProblem = t.Object(
  {
    type: t.Literal('conflict'),
    title: t.String(),
    status: t.Literal(409),
    detail: t.String(),
    rev: t.String(),
    doc: Drawing,
  },
  { title: 'ConflictProblem' },
)

/** 422: what `validateDrawing` found. */
export const InvalidDrawingProblem = t.Object(
  {
    type: t.Literal('invalid_drawing'),
    title: t.String(),
    status: t.Literal(422),
    detail: t.String(),
    problems: t.Array(DrawingProblem),
  },
  { title: 'InvalidDrawingProblem' },
)

export const DrawingEntry = t.Object({
  id: t.String(),
  rev: t.String(),
  size: t.Integer(),
  updatedAt: t.String(),
  trashedAt: t.Optional(t.String()),
})

export const ListQuery = t.Object({
  folder: t.Optional(t.String()),
  /** `1` lists the trash. */
  trash: t.Optional(t.String()),
})
export const IdQuery = t.Object({ id: t.String() })
/** `base` absent creates; any other value must be the stored rev. */
export const SaveQuery = t.Object({ id: t.String(), base: t.Optional(t.String()) })
export const HistoryQuery = t.Object({ id: t.String(), limit: t.Optional(t.String()) })
export const RevisionQuery = t.Object({ id: t.String(), rev: t.String() })
export const PreviewQuery = t.Object({ id: t.String(), scene: t.String() })
/** `format` is `1` (the default) or `2`. */
export const PutPreviewQuery = t.Object({
  id: t.String(),
  scene: t.String(),
  format: t.Optional(t.String()),
})

export const RestoreBody = t.Object({ id: t.String() })
export const MoveBody = t.Object({ from: t.String(), to: t.String() })
export const MkdirBody = t.Object({ folder: t.String() })

export const Listing = t.Object({ folders: t.Array(t.String()), drawings: t.Array(DrawingEntry) })
export const ReadAnswer = t.Object({ doc: Drawing, rev: t.String() })
export const SaveAnswer = t.Object({ rev: t.String() })
export const RestoreAnswer = t.Object({ id: t.String() })
export const HistoryAnswer = t.Object({
  revisions: t.Array(t.Object({ rev: t.String(), at: t.String(), size: t.Integer() })),
})
export const RevisionAnswer = t.Object({ doc: Drawing })

/** The data of a `change` event of `/watch`; `rev` is null when the drawing is gone. */
export const ChangeEvent = t.Object({ id: t.String(), rev: t.Union([t.String(), t.Null()]) })

// The two 200 answers that are no JSON, as `response` schemas (`drawRoutes({ mediaTypes: false })`). `@elysia/openapi`
// builds such a route's answers from those alone, drops one that names no type unless it carries `$schema`, and calls
// the rest `application/json`: the server maps these titles to the real content type.

const $schema = 'https://json-schema.org/draft/2020-12/schema'

export const EventStream = t.Unknown({
  $schema,
  title: 'EventStream',
  description: 'A server-sent event stream (text/event-stream)',
})

export const PreviewImage = t.Unknown({
  $schema,
  title: 'PreviewImage',
  description: 'The image (image/png or image/svg+xml)',
})
