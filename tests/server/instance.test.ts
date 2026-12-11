import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type Server } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { alreadyRunningMessage, releaseServerFile, runningPort } from "../../src/server/core/instance.js"

let dir: string
let serverFile: string
let server: Server | null

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-instance-"))
  serverFile = path.join(dir, "server.json")
  server = null
})
afterEach(async () => {
  const running = server
  if (running) await new Promise<void>((resolve) => running.close(() => resolve()))
  await rm(dir, { recursive: true, force: true })
})

async function listen(): Promise<number> {
  const created = createServer((socket) => socket.end())
  server = created
  await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve))
  const address = created.address()
  if (address === null || typeof address === "string") throw new Error("no port")
  return address.port
}

test("a live instance is reported with its port", async () => {
  const port = await listen()
  await writeFile(serverFile, JSON.stringify({ port, hookToken: "other" }))
  expect(await runningPort(serverFile)).toBe(port)
  expect(JSON.parse(await readFile(serverFile, "utf8"))).toEqual({ port, hookToken: "other" })
})

test("a stale file or no file means nothing is running", async () => {
  expect(await runningPort(serverFile)).toBeNull()
  const port = await listen()
  const running = server
  if (running) await new Promise<void>((resolve) => running.close(() => resolve()))
  server = null
  await writeFile(serverFile, JSON.stringify({ port, hookToken: "old" }))
  const started = Date.now()
  expect(await runningPort(serverFile)).toBeNull()
  expect(Date.now() - started).toBeLessThan(1500)
  await writeFile(serverFile, "not json")
  expect(await runningPort(serverFile)).toBeNull()
})

test("exit cleanup removes only our own file", async () => {
  await writeFile(serverFile, JSON.stringify({ port: 4518, hookToken: "theirs" }))
  releaseServerFile(serverFile, "ours")
  expect(existsSync(serverFile)).toBe(true)

  await writeFile(serverFile, JSON.stringify({ port: 4517, hookToken: "ours" }))
  releaseServerFile(serverFile, "ours")
  expect(existsSync(serverFile)).toBe(false)

  releaseServerFile(serverFile, "ours")
  expect(existsSync(serverFile)).toBe(false)
})

test("the already-running message names the port and the file to delete", () => {
  expect(alreadyRunningMessage(4517, "C:/data/server.json")).toBe(
    "Got6 is already running. Run got6 open to open it. (Port 4517; if it is not running, delete C:/data/server.json and start again.)",
  )
})
