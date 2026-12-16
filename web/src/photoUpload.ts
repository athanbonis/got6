import { MAX_IMAGE_BYTES } from "../../src/shared/imageId.js"

// Long side after re-encoding: a phone photo at about its full size, well under the upload limit.
const MAX_SIDE_PX = 4096
const JPEG_QUALITY = 0.85

// A phone photo the server would refuse: HEIC (iOS mostly hands over JPEG itself, but not from Files), or over the limit.
export function needsJpeg(file: { type: string; size: number; name?: string }): boolean {
  if (/^image\/hei[cf]/.test(file.type) || /\.hei[cf]$/i.test(file.name ?? "")) return true
  return file.size > MAX_IMAGE_BYTES && ["image/jpeg", "image/png", "image/webp"].includes(file.type)
}

export function fitInside(width: number, height: number, side: number = MAX_SIDE_PX): { width: number; height: number } {
  const scale = Math.min(1, side / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// The photo as a JPEG, drawn by the browser; null when it cannot read it or the result is still too large.
export async function asJpeg(file: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement("canvas")
    Object.assign(canvas, fitInside(image.naturalWidth, image.naturalHeight))
    const pen = canvas.getContext("2d")
    if (!pen) return null
    pen.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY))
    return blob !== null && blob.size <= MAX_IMAGE_BYTES ? blob : null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}
