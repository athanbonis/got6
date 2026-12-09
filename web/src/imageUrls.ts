import { apiFetch } from "./apiFetch.js"

// A local object URL, "expired" when the server no longer has it, null on any other failure.
export type ImageSource = string | "expired" | null

// The image route needs the app header, so an <img src> cannot load it; each image is fetched once per page.
const cache = new Map<string, Promise<ImageSource>>()

export function imageSourceFor(status: number): "expired" | null {
  return status === 404 ? "expired" : null
}

async function load(id: string): Promise<ImageSource> {
  try {
    const response = await apiFetch(`/api/images/${encodeURIComponent(id)}`)
    if (!response.ok) return imageSourceFor(response.status)
    return URL.createObjectURL(await response.blob())
  } catch {
    return null
  }
}

export function loadImage(id: string): Promise<ImageSource> {
  const known = cache.get(id)
  if (known) return known
  const loading = load(id).then((source) => {
    // A passing failure is tried again next time.
    if (source === null) cache.delete(id)
    return source
  })
  cache.set(id, loading)
  return loading
}
