import { describe, expect, test } from 'bun:test'
import { downscaleImage } from '../../src/react/files/downscale.js'
import type { DecodeImage, ImageSize } from '../../src/react/files/downscale.js'

// The codec is a stand-in for the browser's canvas: it reads and writes the size in a PNG's header.
// tests/browser/files-browser.test.ts scales a real image.

function png({ width, height }: ImageSize, type = 'image/png'): Blob {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return new Blob([bytes], { type })
}

async function sizeOf(blob: Blob): Promise<ImageSize> {
  const view = new DataView(await blob.arrayBuffer())
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const decode: DecodeImage = async (blob) => ({
  ...(await sizeOf(blob)),
  encode: async (size, type) => png(size, type),
  close: () => {},
})

describe('downscaleImage', () => {
  test('a 3200 by 1600 PNG becomes 1600 by 800', async () => {
    const result = await downscaleImage(png({ width: 3200, height: 1600 }), 1600, decode)
    expect(result).toMatchObject({ width: 1600, height: 800, changed: true })
    expect(await sizeOf(result.blob)).toEqual({ width: 1600, height: 800 })
  })

  test('an 800 by 400 one is returned unchanged', async () => {
    const blob = png({ width: 800, height: 400 })
    const result = await downscaleImage(blob, 1600, decode)
    expect(result).toEqual({ blob, width: 800, height: 400, changed: false })
    expect(result.blob).toBe(blob)
  })

  test('the long side decides, whichever it is, and the format is kept', async () => {
    const result = await downscaleImage(
      png({ width: 1000, height: 4000 }, 'image/jpeg'),
      undefined,
      decode,
    )
    expect(result).toMatchObject({ width: 400, height: 1600, changed: true })
    expect(result.blob.type).toBe('image/jpeg')
  })

  test('SVG and GIF are not read', async () => {
    for (const type of ['image/svg+xml', 'image/gif']) {
      const blob = new Blob(['x'], { type })
      const result = await downscaleImage(blob, 1600, () => Promise.reject(new Error('read')))
      expect(result).toEqual({ blob, width: 0, height: 0, changed: false })
    }
  })
})
