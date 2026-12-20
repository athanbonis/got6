// Keeps the speech model files on the phone, so a Got6 restart or update does not fetch them again over a slow link.
// transformers.js calls match and put with the file's path (/voice-models/<repo>/<file>); each entry is stored under
// that path plus the pinned revision, so a new revision never reads an old file. Only the manifest's files reach here.
export const VOICE_FILES_CACHE = "got6-voice-files"

export interface FileCache {
  match(key: string): Promise<Response | undefined>
  put(key: string, response: Response): Promise<void>
  keys(): Promise<readonly Request[]>
  delete(key: Request | string): Promise<boolean>
}

export interface CacheStore {
  open(name: string): Promise<FileCache>
  delete(name: string): Promise<boolean>
}

export interface KeptFiles {
  match(key: string): Promise<Response | undefined>
  put(key: string, response: Response): Promise<void>
}

const REVISION = "got6-revision"

export function keptKey(key: string, revision: string, origin: string): string {
  const url = new URL(key, origin)
  url.searchParams.set(REVISION, revision)
  return url.href
}

// Never throws: a full or missing store only means the file comes from the computer again.
export function keptVoiceFiles(store: CacheStore | undefined, revision: string, origin: string): KeptFiles {
  let opened: Promise<FileCache | null> | null = null
  const cache = (): Promise<FileCache | null> => {
    opened ??= store === undefined ? Promise.resolve(null) : store.open(VOICE_FILES_CACHE).then((found) => found, () => null)
    return opened
  }
  return {
    async match(key) {
      try {
        return (await (await cache())?.match(keptKey(key, revision, origin))) ?? undefined
      } catch {
        return undefined
      }
    },
    async put(key, response) {
      try {
        const found = await cache()
        if (found === null) return
        await dropOtherRevisions(found, key, revision, origin)
        await found.put(keptKey(key, revision, origin), response)
      } catch {
        // Out of space: the file is used this time and fetched again next time.
      }
    },
  }
}

// One revision per file: an entry for the same path under another revision is dropped before the new one is kept.
async function dropOtherRevisions(cache: FileCache, key: string, revision: string, origin: string): Promise<void> {
  const path = new URL(key, origin).pathname
  for (const request of await cache.keys()) {
    const url = new URL(request.url)
    if (url.pathname === path && url.searchParams.get(REVISION) !== revision) await cache.delete(request)
  }
}

export async function deleteKeptVoiceFiles(store: CacheStore | undefined): Promise<boolean> {
  if (store === undefined) return false
  try {
    return await store.delete(VOICE_FILES_CACHE)
  } catch {
    return false
  }
}

export interface KeptFile {
  path: string
  size: number
}

// Fetches each manifest file once into the kept copy (skipping ones already kept), reporting bytes as they come.
// transformers.js then finds every file there, including in its own size check, which would otherwise fetch each file a
// second time. A file that cannot be kept is fetched again by transformers.js; a failed fetch fails the load.
export async function keepFiles(files: readonly KeptFile[], urlOf: (path: string) => string, kept: KeptFiles, get: (url: string) => Promise<Response>, onProgress: (path: string, loaded: number, total: number) => void): Promise<void> {
  for (const file of files) {
    const url = urlOf(file.path)
    if ((await kept.match(url)) !== undefined) {
      onProgress(file.path, file.size, file.size)
      continue
    }
    const response = await get(url)
    if (!response.ok || response.body === null) throw new Error(`voice file ${response.status}`)
    const bytes = new Uint8Array(file.size)
    let loaded = 0
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (loaded + value.length > bytes.length) throw new Error("voice file too long")
      bytes.set(value, loaded)
      loaded += value.length
      onProgress(file.path, loaded, file.size)
    }
    if (loaded !== file.size) throw new Error("voice file short")
    await kept.put(url, new Response(bytes, { headers: { "content-length": String(file.size), "content-type": file.path.endsWith(".json") ? "application/json" : "application/octet-stream" } }))
  }
}
