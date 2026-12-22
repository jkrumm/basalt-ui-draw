// A preview as the canvas shows its drawing: on the page surface, and in the dark scheme through the editor's own dark
// filter, so the strokes are light on dark exactly as they are on the canvas. A preview of the first format has the
// page painted into the image (white): it is drawn as it is, on a white box, in both schemes. The home page's card and
// table and the revision panel all draw a preview through this part. Spans only, so it may sit inside a paragraph.

import { useResolvedTokens } from 'basalt-ui'
import { cn, vars } from 'basalt-ui/core/cn'
import { BP } from 'basalt-ui/tokens'
import type { ImgHTMLAttributes, ReactElement } from 'react'
import type { PreviewFormat } from '../save/preview.js'
import { DARK_FILTER } from '../theme/dark-filter.js'

export interface PreviewImageProps extends Pick<
  ImgHTMLAttributes<HTMLImageElement>,
  'alt' | 'decoding' | 'height' | 'loading' | 'width'
> {
  src: string
  /** The format the image was stored in; an image of an older format is white all over and shown as it is. */
  format: PreviewFormat
  /** The box around the image: its size, and what places it. */
  className?: string
  /** The image inside the box. */
  imageClassName?: string
}

export function PreviewImage(props: PreviewImageProps): ReactElement {
  const { src, format, className, imageClassName, alt = '', ...image } = props
  const dark = useResolvedTokens()?.scheme === 'dark'
  const transparent = format >= 2
  return (
    <span
      className={cn(
        'flex items-center justify-center overflow-hidden rounded-ctrl border border-border',
        transparent ? 'bg-surface' : 'bg-(--preview-page)',
        className,
      )}
      style={vars({ '--preview-page': BP.white })}
    >
      <img
        {...image}
        src={src}
        alt={alt}
        className={cn(
          'size-full object-contain',
          transparent && dark && 'filter-(--preview-filter)',
          imageClassName,
        )}
        style={vars({ '--preview-filter': DARK_FILTER })}
      />
    </span>
  )
}
