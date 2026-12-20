import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createVoiceModels, hfUrl, type VoiceModels } from "../../src/server/settings/voiceModels.js"
import { registerVoiceRoutes } from "../../src/server/settings/voiceRoutes.js"
import { ALL_VOICE_MODELS, KOKORO_MODELS, KOKORO_REPO, KOKORO_VOICES, VOICE_MODELS, kokoroModelIdFor, voiceModelById, voiceModelMegabytes, type VoiceModelEntry } from "../../src/shared/voiceManifest.js"
import { tempDir } from "./tempDir.js"

const REVISION = "a".repeat(40)
const sha = (data: Buffer): string => createHash("sha256").update(data).digest("hex")
const CONFIG = Buffer.from('{"a":1}')
const WEIGHTS = Buffer.from("w".repeat(5000))
const MODEL: VoiceModelEntry = {
  id: "test-model",
  use: "listen",
  repo: "org/test-model",
  revision: REVISION,
  files: [
    { path: "config.json", sha256: sha(CONFIG), size: CONFIG.length },
    { path: "onnx/encoder.onnx", sha256: sha(WEIGHTS), size: WEIGHTS.length },
  ],
}
const SERVED: Record<string, Buffer> = { [hfUrl(MODEL, "config.json")]: CONFIG, [hfUrl(MODEL, "onnx/encoder.onnx")]: WEIGHTS }

let root: string
let on: boolean
let urls: string[]
let served: Record<string, Buffer>
let voice: VoiceModels

const fakeFetch = async (url: string): Promise<Response> => {
  urls.push(url)
  const body = served[url]
  return body === undefined ? new Response("no", { status: 404 }) : new Response(new Uint8Array(body))
}

const finalDir = (): string => path.join(root, "org", "test-model", REVISION)

beforeEach(async () => {
  root = await tempDir("got6-voice-")
  on = true
  urls = []
  served = { ...SERVED }
  voice = createVoiceModels({ root, fetch: fakeFetch, voiceOn: () => on, models: [MODEL] })
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("manifest", () => {
  test("every model pins a 40-char revision and checksums, with safe plain paths", () => {
    for (const model of ALL_VOICE_MODELS) {
      expect(model.revision).toMatch(/^[0-9a-f]{40}$/)
      expect(model.repo).toMatch(/^[\w-]+\/[\w.-]+$/)
      for (const file of model.files) {
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(file.size).toBeGreaterThan(0)
        expect(file.path).toMatch(/^[\w.-]+(\/[\w.-]+)*$/)
        expect(file.path.split("/")).not.toContain("..")
      }
    }
    expect(voiceModelById("nope")).toBeNull()
    expect(new Set(ALL_VOICE_MODELS.map((model) => model.id)).size).toBe(ALL_VOICE_MODELS.length)
    expect(voiceModelMegabytes(voiceModelById("tiny-wasm") ?? MODEL)).toBeGreaterThan(30)
  })
})

describe("Kokoro entries", () => {
  test("fp16 and fp32 for WebGPU only, both voices, pinned as measured in phase 0", () => {
    expect(KOKORO_MODELS.map((model) => model.id)).toEqual(["kokoro-fp16", "kokoro-fp32"])
    expect(kokoroModelIdFor("fp16")).toBe("kokoro-fp16")
    for (const model of KOKORO_MODELS) {
      expect(model.use).toBe("speak")
      expect(model.repo).toBe(KOKORO_REPO)
      expect(model.revision).toBe("1939ad2a8e416c0acfeecc08a694d14ef25f2231")
      const paths = model.files.map((file) => file.path)
      expect(paths).toEqual(expect.arrayContaining(["config.json", "tokenizer.json", ...KOKORO_VOICES.map((name) => `voices/${name}.bin`)]))
      // No WASM or q8f16 weights: Kokoro on WASM was too slow and q8f16 is broken on WebGPU.
      expect(paths.filter((file) => file.endsWith(".onnx"))).toEqual([model.id === "kokoro-fp16" ? "onnx/model_fp16.onnx" : "onnx/model.onnx"])
    }
    expect(voiceModelMegabytes(voiceModelById("kokoro-fp16") ?? MODEL)).toBe(164)
    expect(voiceModelMegabytes(voiceModelById("kokoro-fp32") ?? MODEL)).toBe(327)
    expect(VOICE_MODELS.every((model) => model.use === "listen")).toBe(true)
  })

  test("a Kokoro download needs the Kokoro voice chosen, not voice input", async () => {
    const kokoro: VoiceModelEntry = { ...MODEL, id: "speak-model", use: "speak" }
    let speak = false
    const both = createVoiceModels({ root, fetch: fakeFetch, voiceOn: () => true, kokoroOn: () => speak, models: [kokoro] })
    expect(await both.start("speak-model")).toEqual({ ok: false, error: "voice_off" })
    expect(urls).toEqual([])
    speak = true
    on = false
    const onlySpeak = createVoiceModels({ root, fetch: fakeFetch, voiceOn: () => on, kokoroOn: () => speak, models: [kokoro, MODEL] })
    expect(await onlySpeak.start("speak-model")).toEqual({ ok: true })
    expect(await onlySpeak.start("test-model")).toEqual({ ok: false, error: "voice_off" })
    await onlySpeak.idle()
    expect(onlySpeak.status("speak-model").phase).toBe("ready")
  })
})

describe("download", () => {
  test("downloads, verifies and renames into place, only from the pinned huggingface urls", async () => {
    expect(await voice.start("test-model")).toEqual({ ok: true })
    await voice.idle()
    expect(urls.sort()).toEqual([`https://huggingface.co/org/test-model/resolve/${REVISION}/config.json`, `https://huggingface.co/org/test-model/resolve/${REVISION}/onnx/encoder.onnx`].sort())
    expect(await readFile(path.join(finalDir(), "onnx", "encoder.onnx"))).toEqual(WEIGHTS)
    expect((await readdir(path.join(finalDir(), "onnx"))).some((name) => name.endsWith(".part"))).toBe(false)
    expect(voice.status("test-model")).toMatchObject({ phase: "ready", done: CONFIG.length + WEIGHTS.length, total: CONFIG.length + WEIGHTS.length })
  })

  test("a checksum mismatch deletes the file and reports an error", async () => {
    served[hfUrl(MODEL, "onnx/encoder.onnx")] = Buffer.from("x".repeat(WEIGHTS.length))
    await voice.start("test-model")
    await voice.idle()
    const status = voice.status("test-model")
    expect(status.phase).toBe("failed")
    expect(status.error).toMatch(/check/i)
    await expect(stat(path.join(finalDir(), "onnx", "encoder.onnx"))).rejects.toThrow()
    await expect(stat(path.join(finalDir(), "onnx", "encoder.onnx.part"))).rejects.toThrow()
  })

  test("a wrong size is refused too", async () => {
    served[hfUrl(MODEL, "config.json")] = Buffer.concat([CONFIG, Buffer.from(" ")])
    await voice.start("test-model")
    await voice.idle()
    expect(voice.status("test-model").phase).toBe("failed")
    await expect(stat(path.join(finalDir(), "config.json"))).rejects.toThrow()
  })

  test("a failed http answer reports an error", async () => {
    delete served[hfUrl(MODEL, "config.json")]
    await voice.start("test-model")
    await voice.idle()
    expect(voice.status("test-model").phase).toBe("failed")
  })

  test("a retry skips verified files and restarts partial ones", async () => {
    served[hfUrl(MODEL, "onnx/encoder.onnx")] = Buffer.from("x".repeat(WEIGHTS.length))
    await voice.start("test-model")
    await voice.idle()
    expect(voice.status("test-model").phase).toBe("failed")
    // The config was kept. Leave a stale partial file behind, then retry with good data.
    await writeFile(path.join(finalDir(), "onnx", "encoder.onnx.part"), "half")
    served = { ...SERVED }
    urls = []
    await voice.start("test-model")
    await voice.idle()
    expect(urls).toEqual([hfUrl(MODEL, "onnx/encoder.onnx")])
    expect(voice.status("test-model").phase).toBe("ready")
  })

  test("a verified file that was changed on disk is fetched again", async () => {
    await voice.start("test-model")
    await voice.idle()
    await writeFile(path.join(finalDir(), "config.json"), Buffer.from('{"a":2}'))
    urls = []
    await voice.start("test-model")
    await voice.idle()
    expect(urls).toEqual([hfUrl(MODEL, "config.json")])
    expect(await readFile(path.join(finalDir(), "config.json"))).toEqual(CONFIG)
  })

  test("refuses when voice is off and fetches nothing", async () => {
    on = false
    expect(await voice.start("test-model")).toEqual({ ok: false, error: "voice_off" })
    expect(urls).toEqual([])
  })

  test("refuses an id that is not in the manifest", async () => {
    expect(await voice.start("../../etc")).toEqual({ ok: false, error: "unknown" })
    expect(await voice.start("onnx-community/whisper-base")).toEqual({ ok: false, error: "unknown" })
    expect(urls).toEqual([])
  })

  test("a second start while one runs does not download twice", async () => {
    await Promise.all([voice.start("test-model"), voice.start("test-model")])
    await voice.idle()
    expect(urls).toHaveLength(2)
  })
})

describe("serving", () => {
  test("gives the path of a verified manifest file only", async () => {
    expect(voice.fileFor("org/test-model", "config.json")).toBeNull()
    await voice.start("test-model")
    await voice.idle()
    expect(voice.fileFor("org/test-model", "config.json")).toBe(path.join(finalDir(), "config.json"))
  })

  test("never maps anything that is not a manifest entry", async () => {
    await voice.start("test-model")
    await voice.idle()
    await writeFile(path.join(root, "secret.txt"), "s")
    for (const [repo, file] of [
      ["org/test-model", "../../secret.txt"],
      ["org/test-model", "..\\..\\secret.txt"],
      ["org/test-model", "/config.json"],
      ["org/test-model", "config.json/../config.json"],
      ["org/test-model", "onnx/encoder.onnx.part"],
      ["org/../test-model", "config.json"],
      ["org/other", "config.json"],
    ] as const) {
      expect(voice.fileFor(repo, file)).toBeNull()
    }
  })

  test("does not serve a file whose size on disk is wrong", async () => {
    await voice.start("test-model")
    await voice.idle()
    await writeFile(path.join(finalDir(), "config.json"), "short")
    expect(voice.fileFor("org/test-model", "config.json")).toBeNull()
  })
})

describe("delete", () => {
  test("removes one model's files", async () => {
    await voice.start("test-model")
    await voice.idle()
    expect(await voice.remove("test-model")).toBe(true)
    expect(voice.status("test-model").phase).toBe("none")
    expect(voice.fileFor("org/test-model", "config.json")).toBeNull()
  })

  test("removes everything, and an unknown id is refused", async () => {
    await voice.start("test-model")
    await voice.idle()
    expect(await voice.remove("nope")).toBe(false)
    expect(await voice.remove(null)).toBe(true)
    await expect(stat(root)).rejects.toThrow()
  })
})

describe("routes", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    app = Fastify()
    registerVoiceRoutes(app, voice)
    await app.ready()
  })
  afterEach(async () => {
    await app.close()
  })

  test("start, status, serve, delete", async () => {
    const started = await app.inject({ method: "POST", url: "/api/voice-model/test-model/download" })
    expect(started.statusCode).toBe(202)
    await voice.idle()
    const status = await app.inject({ method: "GET", url: "/api/voice-model/test-model" })
    expect(status.json()).toMatchObject({ phase: "ready" })
    const file = await app.inject({ method: "GET", url: "/voice-models/org/test-model/config.json" })
    expect(file.statusCode).toBe(200)
    expect(file.rawPayload).toEqual(CONFIG)
    expect(file.headers["content-length"]).toBe(String(CONFIG.length))
    const removed = await app.inject({ method: "DELETE", url: "/api/voice-model/test-model" })
    expect(removed.statusCode).toBe(200)
    expect((await app.inject({ method: "GET", url: "/voice-models/org/test-model/config.json" })).statusCode).toBe(404)
  })

  test("refuses when voice is off, for an unknown id, and from the lead", async () => {
    on = false
    expect((await app.inject({ method: "POST", url: "/api/voice-model/test-model/download" })).statusCode).toBe(403)
    on = true
    expect((await app.inject({ method: "POST", url: "/api/voice-model/nope/download" })).statusCode).toBe(404)
    expect((await app.inject({ method: "GET", url: "/api/voice-model/nope" })).statusCode).toBe(404)
    expect((await app.inject({ method: "POST", url: "/api/voice-model/test-model/download", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
    expect(urls).toEqual([])
  })

  test("serving refuses traversal and unknown files", async () => {
    await app.inject({ method: "POST", url: "/api/voice-model/test-model/download" })
    await voice.idle()
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, "secret.txt"), "s")
    for (const url of ["/voice-models/org/test-model/../../secret.txt", "/voice-models/org/test-model/%2e%2e/%2e%2e/secret.txt", "/voice-models/org/test-model/nothing.json", "/voice-models/secret.txt", "/voice-models/"]) {
      const answer = await app.inject({ method: "GET", url })
      expect(answer.statusCode).toBe(404)
    }
  })
})
