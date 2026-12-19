import { apiFetch } from "./apiFetch.js"
import { isOutsideFolders, localImageAnswer } from "./localImagePaths.js"

// A local object URL, or null when there is nothing to show.
export type LocalImageSource = string | null

// The server needs the app header and a POST, so an <img src> cannot load it; each picture is fetched once per page.
const cache = new Map<string, Promise<LocalImageSource>>()
// Paths the server refused as outside the allowed folders, for the off chip.
const outside = new Set<string>()

export function isOutside(path: string): boolean {
  return outside.has(path)
}

async function load(path: string): Promise<{ source: LocalImageSource; keep: boolean }> {
  try {
    const response = await apiFetch("/api/local-image", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) })
    const answer = localImageAnswer(response.status, response.headers.get("content-type"))
    if (isOutsideFolders(response.status)) outside.add(path)
    if (answer === "show") return { source: URL.createObjectURL(await response.blob()), keep: true }
    return { source: null, keep: answer === "none" }
  } catch {
    return { source: null, keep: false }
  }
}

export function loadLocalImage(path: string): Promise<LocalImageSource> {
  const known = cache.get(path)
  if (known) return known
  const loading = load(path).then(({ source, keep }) => {
    // A passing failure, or a file not there yet, is tried again next time.
    if (!keep) cache.delete(path)
    return source
  })
  cache.set(path, loading)
  return loading
}
