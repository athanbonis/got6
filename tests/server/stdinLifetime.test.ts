import { PassThrough } from "node:stream"
import { expect, test } from "vitest"
import { exitWhenClosed } from "../../src/server/cli/stdinLifetime.js"

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

test("exits once when the input ends", async () => {
  const input = new PassThrough()
  let exits = 0
  exitWhenClosed(input, () => exits++)
  input.write("ignored\n")
  await settle()
  expect(exits).toBe(0)
  input.end()
  await settle()
  input.destroy()
  await settle()
  expect(exits).toBe(1)
})

test("exits when the input breaks", async () => {
  const input = new PassThrough()
  let exits = 0
  exitWhenClosed(input, () => exits++)
  input.destroy(new Error("pipe gone"))
  await settle()
  expect(exits).toBe(1)
})
