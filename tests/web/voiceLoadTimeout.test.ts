import { afterEach, expect, test, vi } from "vitest"
import { LOAD_TIMEOUT_MS, voiceModelProblem, withTimeout } from "../../web/src/voiceEngine.js"

afterEach(() => {
  vi.useRealTimers()
})

test("a model load that never answers fails after the limit and drops the worker", async () => {
  vi.useFakeTimers()
  let dropped = 0
  const hung = withTimeout(new Promise<string>(() => undefined), LOAD_TIMEOUT_MS, () => dropped++)
  const caught = hung.catch((error: unknown) => (error as Error).message)
  await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS - 1)
  expect(dropped).toBe(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(await caught).toBe("timed out")
  expect(dropped).toBe(1)
})

test("a load that answers in time keeps its answer and its error", async () => {
  let dropped = 0
  expect(await withTimeout(Promise.resolve("ok"), 1000, () => dropped++)).toBe("ok")
  await expect(withTimeout(Promise.reject(new Error("voice failed")), 1000, () => dropped++)).rejects.toThrow("voice failed")
  expect(dropped).toBe(0)
})

test("before any load, a refused model is reported as not downloaded", () => {
  expect(voiceModelProblem()).toBe("download")
})
