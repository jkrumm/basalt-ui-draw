// One drawing on the home page: its preview, name and age, the whole card a link to it, with a star and
// the actions of the tree behind a menu. A preview is an image the browser fetches only once it is near.

import { useFormat } from 'basalt-ui'
import { Button } from 'basalt-ui/ui/button'
import { Card, CardLink } from 'basalt-ui/ui/card'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from 'basalt-ui/ui/menu'
import { Ellipsis, ExternalLink, Pencil, Shapes, Star, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { useDraw } from '../DrawProvider.js'
import type { HomeDrawing } from './use-home-model.js'

/** The box every preview sits in, so a card is as tall before its image as after. */
const WIDTH = 640
const HEIGHT = 480

interface ThumbnailProps {
  drawing: HomeDrawing
  /** A preview that is not there yet is asked for again when this changes. */
  now: number
}

function Thumbnail({ drawing, now }: ThumbnailProps): ReactElement {
  const { id, rev } = drawing
  const { previews } = useDraw()
  const [found, setFound] = useState<{ id: string; rev: string; url: string } | null>(null)
  const current = found?.id === id && found.rev === rev
  // the image of the revision before stays until the new one is there
  const url = found?.id === id ? found.url : undefined

  useEffect(() => {
    if (previews === undefined || current) return undefined
    let live = true
    void (async () => {
      try {
        const next = await previews.get(id, rev)
        if (live && next !== undefined) setFound({ id, rev, url: next })
      } catch {
        // a preview that cannot be read is one that is not there
      }
    })()
    return () => {
      live = false
    }
    // `now` asks again for a preview a save had not stored yet
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the clock is the retry
  }, [previews, id, rev, current, now])

  return (
    <div className="flex aspect-4/3 w-full items-center justify-center overflow-hidden rounded-ctrl bg-accent">
      {url === undefined ? (
        <span className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
          <Shapes aria-hidden />
          No preview yet
        </span>
      ) : (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          width={WIDTH}
          height={HEIGHT}
          className="size-full object-contain"
        />
      )}
    </div>
  )
}

export interface DrawCardProps {
  drawing: HomeDrawing
  favourite: boolean
  now: number
  onFavourite: () => void
  onOpen: () => void
  onRename: () => void
  onTrash: () => void
}

export function DrawCard(props: DrawCardProps): ReactElement {
  const { drawing, favourite, now, onFavourite, onOpen, onRename, onTrash } = props
  const { hrefFor } = useDraw()
  const f = useFormat()
  const { name } = drawing

  return (
    <Card>
      <CardLink href={hrefFor(drawing.id)} label={name} />
      <div className="flex min-w-0 flex-col gap-2">
        <Thumbnail drawing={drawing} now={now} />
        <span className="line-clamp-3 font-medium break-words">{name}</span>
        <div className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {f.relative(Date.parse(drawing.updatedAt), now, { style: 'compact' })}
          </span>
          {/* above the card's link, which covers everything else */}
          <div className="relative z-1 flex shrink-0 items-center">
            <Button
              shape="icon"
              variant="ghost"
              size="sm"
              aria-label={favourite ? `Remove ${name} from favorites` : `Add ${name} to favorites`}
              aria-pressed={favourite}
              onClick={onFavourite}
            >
              <Star className={favourite ? 'fill-current' : undefined} />
            </Button>
            <Menu>
              <MenuTrigger
                render={
                  <Button shape="icon" variant="ghost" size="sm" aria-label={`Actions for ${name}`}>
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
  )
}
