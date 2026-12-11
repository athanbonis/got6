import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { alreadyRunningMessage } from "../../src/server/core/instance.js"
import { createOpenLinks } from "../../src/server/core/openLinks.js"
import { createSignIn } from "../../src/server/http/signIn.js"
import { RESTART_EXIT_CODE, supervise, type ParentMessage, type SupervisedChild } from "../../src/server/cli/supervisor.js"
import { runningLine } from "../../src/server/cli/startOutput.js"

// Invariant 3: what a start prints never holds the session key or the hook token.
const SESSION_KEY = "5e55" + "1".repeat(60)
const HOOK_TOKEN = "70ce" + "2".repeat(60)
const leaks = (line: string): boolean => line.includes(SESSION_KEY) || line.includes(HOOK_TOKEN)

test("the start line's link holds only a one-time key, never the session key or the hook token", () => {
  const links = createOpenLinks()
  const { url, line } = runningLine("127.0.0.1", 4517, links)
  expect(line).toBe(`Got6 is running at ${url} (works once, within a minute; got6 open makes another)`)
  expect(leaks(line)).toBe(false)
  const key = new URL(url).searchParams.get("key") ?? ""
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  expect(url).toBe(`http://127.0.0.1:4517/?key=${key}`)
  // One use only; the session key is no sign-in key.
  expect(links.redeem(SESSION_KEY)).toBe(false)
  expect(links.redeem(key)).toBe(true)
  expect(links.redeem(key)).toBe(false)
})

test("sign-in, already-running and supervisor lines never hold the session key or the hook token", async () => {
  const printed: string[] = []
  const signIn = createSignIn({ url: (key) => `http://127.0.0.1:4517/?key=${key}`, openBrowser: () => undefined, print: (line) => void printed.push(line) })
  signIn.deliver("a".repeat(64))
  signIn.used()
  printed.push(alreadyRunningMessage(4517, "/data/server.json"))

  // The supervisor holds the session key: restart until it gives up, logging each time.
  const sent: ParentMessage[] = []
  const code = await supervise(["start"], {
    spawn: (): SupervisedChild => ({
      exited: Promise.resolve(RESTART_EXIT_CODE),
      send: (message) => void sent.push(message),
      onMessage: (listener) => {
        listener({ kind: "ready" })
        listener({ kind: "listening", port: 4517 })
      },
      kill: () => undefined,
    }),
    newSecret: () => SESSION_KEY,
    now: () => 0,
    onStop: () => undefined,
    forwardSignals: false,
    log: (line) => void printed.push(line),
    setTimer: () => undefined,
  })
  expect(code).toBe(1)
  // The key goes only to the child, over IPC.
  expect(sent[0]).toEqual({ kind: "hello", sessionKey: SESSION_KEY, port: null })
  expect(printed.length).toBeGreaterThan(4)
  expect(printed.filter(leaks)).toEqual([])
  expect(printed.filter((line) => line.includes("a".repeat(64)))).toEqual([])
})

test("no console call in the server passes the session key or the hook token", () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/server")
  // demo.ts is the dev-only demo (pnpm dev:demo): a throwaway server with fake data and its own throwaway key.
  // Recursive, so files in subfolders are checked too.
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => name.split(path.sep).join("/"))
    .filter((name) => name.endsWith(".ts") && name !== "demo.ts")
  expect(files.length).toBeGreaterThan(200)
  const found: string[] = []
  for (const name of files) {
    for (const line of readFileSync(path.join(dir, name), "utf8").split("\n")) {
      if (/console\.(log|error|warn|info|debug)|print:|log:/.test(line) && /\b(sessionKey|hookToken)\b/.test(line)) found.push(`${name}: ${line.trim()}`)
    }
  }
  expect(found).toEqual([])
})
