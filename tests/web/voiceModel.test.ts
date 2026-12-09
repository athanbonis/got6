import { expect, test } from "vitest"
import { chooseModel, deleteVoiceCache, VOICE_CACHE_NAME } from "../../web/src/voiceModel.js"

test("auto: the larger model on WebGPU, the smaller one without", () => {
  expect(chooseModel("auto", true)).toMatchObject({ size: "large", device: "webgpu", id: "onnx-community/whisper-base" })
  expect(chooseModel("auto", false)).toMatchObject({ size: "small", device: "wasm", id: "onnx-community/whisper-tiny" })
})

test("a forced choice wins; large without a GPU still runs on wasm", () => {
  expect(chooseModel("small", true)).toMatchObject({ size: "small", device: "webgpu" })
  expect(chooseModel("large", false)).toMatchObject({ size: "large", device: "wasm" })
})

test("both models are multilingual", () => {
  for (const pref of ["large", "small"] as const) expect(chooseModel(pref, false).id).not.toMatch(/\.en$/)
})

test("deleting the cache drops the model files and says whether it did", async () => {
  const removed: string[] = []
  const caches = {
    delete: async (name: string) => {
      removed.push(name)
      return true
    },
  }
  expect(await deleteVoiceCache(caches)).toBe(true)
  expect(removed).toEqual([VOICE_CACHE_NAME])
})

test("no cache storage, or a failure, is a plain false", async () => {
  expect(await deleteVoiceCache(undefined)).toBe(false)
  const broken = {
    delete: async (): Promise<boolean> => {
      throw new Error("x")
    },
  }
  expect(await deleteVoiceCache(broken)).toBe(false)
})

test("each choice maps to a pinned download with its size from the manifest", () => {
  expect(chooseModel("auto", true)).toMatchObject({ manifestId: "base-webgpu" })
  expect(chooseModel("auto", false)).toMatchObject({ manifestId: "tiny-wasm" })
  for (const pref of ["large", "small"] as const) for (const gpu of [true, false]) expect(chooseModel(pref, gpu).megabytes).toBeGreaterThan(30)
})
