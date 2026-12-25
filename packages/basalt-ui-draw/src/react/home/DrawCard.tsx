// One drawing on the home page: its preview, whole name, summary and one line of facts, the whole card a link to
// it, with a star and the actions of the tree behind a menu. A preview is an image the browser fetches only once
// it is near.

import { useFormat } from 'basalt-ui'
import { cn } from 'basalt-ui/core/cn'
import { Button } from 'basalt-ui/ui/button'
import { Card, CardLink } from 'basalt-ui/ui/card'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from 'basalt-ui/ui/menu'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import { Ellipsis, ExternalLink, Pencil, Shapes, Star, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { ReactElement, RefObject } from 'react'
import { useDraw } from '../draw-context.js'
import { PreviewImage } from '../preview/PreviewImage.js'
import type { PreviewFormat } from '../save/preview.js'
import type { HomeDrawing } from './use-home-model.js'

/** The box every preview sits in, so a card is as tall before its image as after. */
const WIDTH = 640
const HEIGHT = 480

interface ThumbnailProps {
  drawing: HomeDrawing
  /** A preview that is not there yet is asked for again when this changes. */
  now: number
  /** The table's size: the image alone, 40 px wide, with no words. */
  compact?: boolean
}

export function Thumbnail({ drawing, now, compact = false }: ThumbnailProps): ReactElement {
  const { id, rev } = drawing
  const { previews } = useDraw()
  const [found, setFound] = useState<{
    id: string
    rev: string
    url: string
    format: PreviewFormat
  } | null>(null)
  const current = found?.id === id && found.rev === rev
  // the image of the revision before stays until the new one is there
  const shown = found?.id === id ? found : undefined

  const [stored, setStored] = useState(0)
  useEffect(() => previews?.subscribe?.(() => setStored((count) => count + 1)), [previews])

  useEffect(() => {
    if (previews === undefined || current) return undefined
    let live = true
    void (async () => {
      try {
        const next = await previews.get(id, rev)
        // a bare URL is an image of the first format, the one a store that keeps no format hands back
        if (live && next !== undefined) {
          setFound(
            typeof next === 'string' ? { id, rev, url: next, format: 1 } : { id, rev, ...next },
          )
        }
      } catch {
        // a preview that cannot be read is one that is not there
      }
    })()
    return () => {
      live = false
    }
    // `now` asks again for a preview a save had not stored yet
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the clock and a new image are the retries
  }, [previews, id, rev, current, now, stored])

  const box = cn('aspect-4/3', compact ? 'w-10' : 'w-full')
  if (shown === undefined) {
    return (
      <div
        className={cn(
          'flex items-center justify-center overflow-hidden rounded-ctrl bg-accent',
          box,
        )}
      >
        <span className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
          <Shapes aria-hidden />
          {!compact && 'No preview yet'}
        </span>
      </div>
    )
  }
  return (
    <PreviewImage
      src={shown.url}
      format={shown.format}
      loading="lazy"
      decoding="async"
      width={WIDTH}
      height={HEIGHT}
      className={box}
    />
  )
}

/** The folder's last two segments, `a / b` of `x/a/b`; nothing at the top. */
export const folderTail = (folder: string | null): string | undefined =>
  folder === null ? undefined : folder.split('/').slice(-2).join(' / ')

/** Whether the text of `ref` is cut by its line clamp, kept up to date as the card changes size. */
function useCut(name: string): { ref: RefObject<HTMLSpanElement | null>; cut: boolean } {
  const ref = useRef<HTMLSpanElement | null>(null)
  const [cut, setCut] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (element === null) return undefined
    const measure = (): void => setCut(element.scrollHeight > element.clientHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
    // the name decides what is cut, the observer what the card's width does to it
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new name is measured again
  }, [name])
  return { ref, cut }
}

export interface DrawCardProps {
  drawing: HomeDrawing
  now: number
  onFavourite: () => void
  onOpen: () => void
  onRename: () => void
  onTrash: () => void
}

export function DrawCard(props: DrawCardProps): ReactElement {
  const { drawing, now, onFavourite, onOpen, onRename, onTrash } = props
  const { hrefFor } = useDraw()
  const f = useFormat()
  const { name, favourite, elements, summary } = drawing
  const { ref, cut } = useCut(name)
  const facts = [
    folderTail(drawing.folder),
    elements === undefined
      ? undefined
      : `${f.number(elements)} ${elements === 1 ? 'element' : 'elements'}`,
    f.relative(Date.parse(drawing.updatedAt), now, { style: 'compact' }),
  ].filter((fact) => fact !== undefined)

  return (
    // the whole name in a tooltip while the line clamp cuts it; the card's link covers the name itself
    <Tooltip label={name} {...(!cut && { open: false })}>
      <Card>
        <CardLink href={hrefFor(drawing.id)} label={name} />
        <div className="flex min-w-0 flex-col gap-2">
          <Thumbnail drawing={drawing} now={now} />
          <span ref={ref} className="line-clamp-2 text-md font-medium break-words">
            {name}
          </span>
          {summary !== undefined && (
            <p className="line-clamp-4 text-sm break-words text-muted-foreground">{summary}</p>
          )}
          <div className="flex min-w-0 items-center gap-1">
            {/* a fact moves to the next line whole; only one wider than the line breaks inside */}
            <span className="min-w-0 flex-1 text-sm text-muted-foreground">
              {facts.map((fact, index) => (
                <Fragment key={fact}>
                  {index > 0 && ' '}
                  <span className="inline-block max-w-full break-words">
                    {index < facts.length - 1 ? `${fact} ·` : fact}
                  </span>
                </Fragment>
              ))}
            </span>
            {/* above the card's link, which covers everything else */}
            <div className="relative z-1 flex shrink-0 items-center">
              <Button
                shape="icon"
                variant="ghost"
                size="sm"
                aria-label={
                  favourite ? `Remove ${name} from favorites` : `Add ${name} to favorites`
                }
                aria-pressed={favourite}
                onClick={onFavourite}
              >
                <Star className={favourite ? 'fill-current' : undefined} />
              </Button>
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      shape="icon"
                      variant="ghost"
                      size="sm"
                      aria-label={`Actions for ${name}`}
                    >
                      <Ellipsis />
                    </Button>
                  }
                />
                <MenuContent align="end">
                  <MenuItem onClick={onOpen}>
                    <ExternalLink />
                    Open
                  </MenuItem>
                  <MenuItem onClick={onRename}>
                    <Pencil />
                    Rename
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem destructive onClick={onTrash}>
                    <Trash2 />
                    Move to trash
                  </MenuItem>
                </MenuContent>
              </Menu>
            </div>
          </div>
        </div>
      </Card>
    </Tooltip>
  )
}
