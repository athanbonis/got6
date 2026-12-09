import { expect, test } from "vitest"
import { deleteQuestion, downloadNote, NO_DOWNLOAD, parseStatus, percentOf, runDownload, type DownloadApi, type DownloadStatus } from "../../web/src/voiceDownload.js"

const at = (phase: DownloadStatus["phase"], done: number, total = 100): DownloadStatus => ({ phase, done, total, error: null })

test("the switch text is exact and takes its size from the caller", () => {
  expect(downloadNote(77)).toBe("Downloads a speech model (about 77 MB) from Hugging Face to your computer. Your audio never leaves your machine.")
  expect(deleteQuestion(77)).toContain("Also delete the voice model (77 MB)?")
})

test("a server status is checked before it is used", () => {
  expect(parseStatus({ id: "x", phase: "downloading", done: 5, total: 10 })).toEqual({ phase: "downloading", done: 5, total: 10, error: null })
  expect(parseStatus({ phase: "failed", done: 0, total: 10, error: "No" })?.error).toBe("No")
  expect(parseStatus({ phase: "weird", done: 0, total: 10 })).toBeNull()
  expect(parseStatus("x")).toBeNull()
})

test("percent is whole, capped, and 100 when ready", () => {
  expect(percentOf(at("downloading", 1, 3))).toBe(33)
  expect(percentOf(at("downloading", 5, 0))).toBe(0)
  expect(percentOf(at("downloading", 500))).toBe(100)
  expect(percentOf(at("ready", 0))).toBe(100)
})

function fakeApi(start: DownloadStatus | null, later: (DownloadStatus | null)[]): DownloadApi & { waits: number } {
  const queue = [...later]
  const api = {
    waits: 0,
    start: async () => start,
    status: async () => queue.shift() ?? null,
    wait: async () => {
      api.waits++
    },
  }
  return api
}

test("a download is followed until it is ready", async () => {
  const seen: number[] = []
  const api = fakeApi(at("downloading", 0), [at("downloading", 40), at("ready", 100)])
  const last = await runDownload("m", (status) => seen.push(percentOf(status)), api)
  expect(last.phase).toBe("ready")
  expect(seen).toEqual([0, 40, 100])
  expect(api.waits).toBe(2)
})

test("a refused start, or a lost server, is a plain failure", async () => {
  expect((await runDownload("m", () => undefined, fakeApi(null, []))).phase).toBe("failed")
  const lost = await runDownload("m", () => undefined, fakeApi(at("downloading", 0), [null]))
  expect(lost).toMatchObject({ phase: "failed" })
  expect(lost.error).toContain("Try again")
})

test("it stops following when no longer wanted", async () => {
  const api = fakeApi(at("downloading", 0), [at("downloading", 10)])
  await runDownload("m", () => undefined, api, () => false)
  expect(api.waits).toBe(0)
  expect(NO_DOWNLOAD.phase).toBe("none")
})
