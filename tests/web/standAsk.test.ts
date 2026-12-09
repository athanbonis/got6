import { expect, test, vi } from "vitest"
import { createStandAsk, STAND_QUESTION } from "../../web/src/standAsk.js"

function later<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

test("the button sends 'Where do we stand?' as the owner's message", async () => {
  const send = vi.fn(async () => ({ ok: true, note: null }))
  const outcome = await createStandAsk(send)()
  expect(send).toHaveBeenCalledExactlyOnceWith("Where do we stand?")
  expect(STAND_QUESTION).toBe("Where do we stand?")
  expect(outcome).toEqual({ ok: true, note: null })
})

test("a double click sends once", async () => {
  const gate = later<{ ok: boolean; note: string | null }>()
  const send = vi.fn(() => gate.promise)
  const ask = createStandAsk(send)
  const first = ask()
  const second = ask()
  expect(await second).toBeNull()
  gate.resolve({ ok: true, note: null })
  expect(await first).toEqual({ ok: true, note: null })
  expect(send).toHaveBeenCalledTimes(1)
})

test("a retry while the first send is still going is ignored; after a failure it sends again, once", async () => {
  const gate = later<{ ok: boolean; note: string | null }>()
  const send = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue({ ok: true, note: null })
  const ask = createStandAsk(send)
  const first = ask()
  expect(await ask()).toBeNull()
  gate.resolve({ ok: false, note: "Lead is not responding." })
  expect(await first).toEqual({ ok: false, note: "Lead is not responding." })
  expect(await ask()).toEqual({ ok: true, note: null })
  expect(send).toHaveBeenCalledTimes(2)
})

test("a send that throws is a failure and frees the button", async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ ok: true, note: null })
  const ask = createStandAsk(send)
  expect(await ask()).toEqual({ ok: false, note: "Could not ask. Try again." })
  expect(await ask()).toEqual({ ok: true, note: null })
})

test("it sends only its own question, never composer text", async () => {
  const send = vi.fn(async (_text: string) => ({ ok: true, note: null }))
  const ask = createStandAsk(send)
  expect(ask.length).toBe(0)
  await ask()
  expect(send.mock.calls).toEqual([["Where do we stand?"]])
})
