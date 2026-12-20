import { expect, test } from "vitest"
import { deleteKeptVoiceFiles, keepFiles, keptVoiceFiles, VOICE_FILES_CACHE, type CacheStore, type FileCache } from "../../web/src/voiceFileCache.js"

const ORIGIN = "https://phone.example"

function memoryStore(): { store: CacheStore; entries: Map<string, Response>; deleted: string[] } {
  const entries = new Map<string, Response>()
  const deleted: string[] = []
  const cache: FileCache = {
    match: async (key) => entries.get(key)?.clone(),
    put: async (key, response) => void entries.set(key, response),
    keys: async () => [...entries.keys()].map((key) => new Request(key)),
    delete: async (key) => entries.delete(typeof key === "string" ? key : key.url),
  }
  return {
    entries,
    deleted,
    store: {
      open: async (name) => {
        expect(name).toBe(VOICE_FILES_CACHE)
        return cache
      },
      delete: async (name) => {
        deleted.push(name)
        return true
      },
    },
  }
}

const FILE = "/voice-models/onnx-community/whisper-tiny/onnx/encoder_model_quantized.onnx"

test("a kept file is found again under the same revision, so a restart does not fetch it", async () => {
  const { store } = memoryStore()
  await keptVoiceFiles(store, "rev1", ORIGIN).put(FILE, new Response("model"))
  // A new page (Got6 restarted or updated) with the same pinned revision.
  const again = await keptVoiceFiles(store, "rev1", ORIGIN).match(FILE)
  expect(await again?.text()).toBe("model")
})

test("a new revision never reads the old file, and replaces it", async () => {
  const { store, entries } = memoryStore()
  await keptVoiceFiles(store, "rev1", ORIGIN).put(FILE, new Response("old"))
  const next = keptVoiceFiles(store, "rev2", ORIGIN)
  expect(await next.match(FILE)).toBeUndefined()
  await next.put(FILE, new Response("new"))
  expect(entries.size).toBe(1)
  expect(await (await next.match(FILE))?.text()).toBe("new")
})

test("no store, or a full one, only means fetching again", async () => {
  expect(await keptVoiceFiles(undefined, "rev1", ORIGIN).match(FILE)).toBeUndefined()
  await keptVoiceFiles(undefined, "rev1", ORIGIN).put(FILE, new Response("x"))
  const full: CacheStore = {
    open: async () => ({ match: async () => undefined, put: async () => Promise.reject(new Error("QuotaExceededError")), keys: async () => [], delete: async () => false }),
    delete: async () => false,
  }
  await expect(keptVoiceFiles(full, "rev1", ORIGIN).put(FILE, new Response("x"))).resolves.toBeUndefined()
})

test("removing the voice model deletes the kept copy too", async () => {
  const { store, deleted } = memoryStore()
  expect(await deleteKeptVoiceFiles(store)).toBe(true)
  expect(deleted).toEqual([VOICE_FILES_CACHE])
  expect(await deleteKeptVoiceFiles(undefined)).toBe(false)
})

test("each file is fetched once into the kept copy, and not at all the next time", async () => {
  const { store } = memoryStore()
  const files = [
    { path: "config.json", size: 2 },
    { path: "onnx/model.onnx", size: 5 },
  ]
  const body: Record<string, string> = { "/voice-models/o/m/config.json": "{}", "/voice-models/o/m/onnx/model.onnx": "abcde" }
  const fetched: string[] = []
  const get = async (url: string): Promise<Response> => {
    fetched.push(url)
    return new Response(body[url])
  }
  const seen: number[] = []
  const urlOf = (path: string): string => `/voice-models/o/m/${path}`
  await keepFiles(files, urlOf, keptVoiceFiles(store, "rev1", ORIGIN), get, (_path, loaded) => seen.push(loaded))
  expect(fetched).toEqual(Object.keys(body))
  expect(seen.at(-1)).toBe(5)
  const kept = keptVoiceFiles(store, "rev1", ORIGIN)
  expect(await (await kept.match("/voice-models/o/m/onnx/model.onnx"))?.text()).toBe("abcde")
  // Got6 restarted: the phone has them all.
  await keepFiles(files, urlOf, kept, get, () => undefined)
  expect(fetched).toHaveLength(2)
})

test("a short or refused file fails the load instead of keeping a bad copy", async () => {
  const { store, entries } = memoryStore()
  const kept = keptVoiceFiles(store, "rev1", ORIGIN)
  await expect(keepFiles([{ path: "a.onnx", size: 10 }], (p) => `/voice-models/o/m/${p}`, kept, async () => new Response("abc"), () => undefined)).rejects.toThrow("short")
  await expect(keepFiles([{ path: "a.onnx", size: 10 }], (p) => `/voice-models/o/m/${p}`, kept, async () => new Response("no", { status: 404 }), () => undefined)).rejects.toThrow("404")
  expect(entries.size).toBe(0)
})
