import { afterEach, expect, test, vi } from "vitest"
import { LOAD_TIMEOUT_MS, voiceModelProblem, withIdleTimeout } from "../../web/src/voiceEngine.js"

afterEach(() => {
  vi.useRealTimers()
})

test("a model load that never answers fails after the limit and drops the worker", async () => {
  vi.useFakeTimers()
  let dropped = 0
  const hung = withIdleTimeout(new Promise<string>(() => undefined), LOAD_TIMEOUT_MS, () => dropped++)
  const caught = hung.done.catch((error: unknown) => (error as Error).message)
  await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS - 1)
  expect(dropped).toBe(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(await caught).toBe("timed out")
  expect(dropped).toBe(1)
})

test("progress restarts the wait, so a slow download that keeps moving is not cut off", async () => {
  vi.useFakeTimers()
  let dropped = 0
  let finish: (value: string) => void = () => undefined
  const slow = withIdleTimeout(new Promise<string>((resolve) => (finish = resolve)), LOAD_TIMEOUT_MS, () => dropped++)
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS - 1000)
    slow.touch()
  }
  expect(dropped).toBe(0)
  finish("ok")
  expect(await slow.done).toBe("ok")
  slow.touch()
  await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS * 2)
  expect(dropped).toBe(0)
})

test("a load that answers in time keeps its answer and its error", async () => {
  let dropped = 0
  expect(await withIdleTimeout(Promise.resolve("ok"), 1000, () => dropped++).done).toBe("ok")
  await expect(withIdleTimeout(Promise.reject(new Error("voice failed")), 1000, () => dropped++).done).rejects.toThrow("voice failed")
  expect(dropped).toBe(0)
})

test("before any load, a refused model is reported as not downloaded", () => {
  expect(voiceModelProblem()).toBe("download")
})
