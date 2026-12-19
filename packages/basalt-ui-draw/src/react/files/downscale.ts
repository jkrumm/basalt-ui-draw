// An image larger than a drawing needs is scaled down before it is stored: images are data URLs inside the JSON,
// so a 4 MB photo is 5 MB of text.

/** The long side of an image in a drawing, in pixels. */
export const MAX_IMAGE_SIDE = 1600

const JPEG_QUALITY = 0.85
/** SVG is not pixels and a canvas would drop a GIF's animation: both stay as they are. */
const RESAMPLED = new Set(['image/png', 'image/jpeg', 'image/webp'])

export interface ImageSize {
  width: number
  height: number
}

export interface DecodedImage extends ImageSize {
  encode(size: ImageSize, type: string): Promise<Blob>
  close(): void
}

export type DecodeImage = (blob: Blob) => Promise<DecodedImage>

export interface DownscaledImage extends ImageSize {
  blob: Blob
  changed: boolean
}

const decodeInBrowser: DecodeImage = async (blob) => {
  const bitmap = await createImageBitmap(blob)
  return {
    width: bitmap.width,
    height: bitmap.height,
    encode({ width, height }, type) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (context === null) return Promise.reject(new Error('no 2d canvas to scale the image on'))
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, width, height)
      return new Promise((resolve, reject) => {
        canvas.toBlob(
          (out) => (out === null ? reject(new Error('the image did not encode')) : resolve(out)),
          type,
          JPEG_QUALITY,
        )
      })
    },
    close: () => bitmap.close(),
  }
}

/**
 * The image with its long side at most `max`, in its own format. One that already fits comes back as it is. So do
 * SVG and GIF, which are not read: their `width` and `height` are 0.
 */
export async function downscaleImage(
  blob: Blob,
  max: number = MAX_IMAGE_SIDE,
  decode: DecodeImage = decodeInBrowser,
): Promise<DownscaledImage> {
  if (!RESAMPLED.has(blob.type)) return { blob, width: 0, height: 0, changed: false }
  const image = await decode(blob)
  try {
    const { width, height } = image
    const long = Math.max(width, height)
    if (long <= max) return { blob, width, height, changed: false }
    const size = {
      width: Math.max(1, Math.round((width * max) / long)),
      height: Math.max(1, Math.round((height * max) / long)),
    }
    return { blob: await image.encode(size, blob.type), ...size, changed: true }
  } finally {
    image.close()
  }
}
