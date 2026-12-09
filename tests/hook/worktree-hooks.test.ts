import { spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type IncomingHttpHeaders, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"

const GUARD = path.resolve("src/hook/guard-hook.mjs")
const ENTER = path.resolve("src/hook/worktree-hook.mjs")
const TOKEN = "hook-token-abc"
const BASE = { session_id: "s-1", transcript_path: "C:/tmp/invented.jsonl", cwd: "C:/work/invented", permission_mode: "default" }
const EDIT = { ...BASE, hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "src/a.ts", content: "secret body" }, tool_use_id: "t1" }
const ENTERED = { ...BASE, cwd: "C:/work/invented/.claude/worktrees/fixer", hook_event_name: "PostToolUse", tool_name: "EnterWorktree", tool_input: { name: "fixer" }, tool_response: { ok: true }, tool_use_id: "t2" }

type Seen = { url: string; headers: IncomingHttpHeaders; body: unknown }
type Run = { code: number | null; stdout: string; stderr: string }

let home: string
let server: Server | null

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "got6-wthook-"))
  server = null
})
afterEach(async () => {
  const running = server
  if (running) await new Promise<void>((resolve) => running.close(() => resolve()))
  await rm(home, { recursive: true, force: true })
})

function runHook(script: string, env: Record<string, string>, input: unknown): Promise<Run> {
  // The profile is the temp folder too, so ~/.got6 is never the real one. Drop any GOT6_* the test runner inherited.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GOT6_")))
  const full: NodeJS.ProcessEnv = { ...inherited, USERPROFILE: home, HOME: home, GOT6_HOME: home, ...env }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { env: full })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(JSON.stringify(input))
  })
}

async function startServer(reply: unknown, seen: Seen[]): Promise<void> {
  const created = createServer((req, res) => {
    let raw = ""
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()))
    req.on("end", () => {
      seen.push({ url: req.url ?? "", headers: req.headers, body: JSON.parse(raw) })
      if (reply === null) {
        res.statusCode = 204
        res.end()
        return
      }
      res.setHeader("content-type", "application/json")
      res.end(JSON.stringify(reply))
    })
  })
  server = created
  await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve))
  const address: AddressInfo | string | null = created.address()
  if (address === null || typeof address === "string") throw new Error("no port")
  await writeFile(path.join(home, "server.json"), JSON.stringify({ port: address.port, hookToken: TOKEN }))
}

test("guard: denies with Got6's reason, sending the path but never the content", async () => {
  const seen: Seen[] = []
  await startServer({ deny: "Call EnterWorktree first." }, seen)
  const result = await runHook(GUARD, { GOT6_PANE_ID: "w1:p1" }, EDIT)
  expect(result.code).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Call EnterWorktree first." } })
  expect(seen[0].url).toBe("/api/hook/guard")
  expect(seen[0].headers["x-hook-token"]).toBe(TOKEN)
  expect(seen[0].body).toEqual({ paneId: "w1:p1", cwd: "C:/work/invented", action: { kind: "edit", path: "src/a.ts" } })
})

test("guard: maps notebooks and both shells", async () => {
  const seen: Seen[] = []
  await startServer(null, seen)
  const env = { GOT6_PANE_ID: "pp-1" }
  await runHook(GUARD, env, { ...EDIT, tool_name: "NotebookEdit", tool_input: { notebook_path: "n.ipynb" } })
  await runHook(GUARD, env, { ...EDIT, tool_name: "Bash", tool_input: { command: "ls" } })
  const last = await runHook(GUARD, env, { ...EDIT, tool_name: "PowerShell", tool_input: { command: "gci" } })
  expect(last.stdout).toBe("")
  expect(seen.map((entry) => entry.body)).toEqual([
    { paneId: "pp-1", cwd: "C:/work/invented", action: { kind: "edit", path: "n.ipynb" } },
    { paneId: "pp-1", cwd: "C:/work/invented", action: { kind: "command", shell: "bash", command: "ls" } },
    { paneId: "pp-1", cwd: "C:/work/invented", action: { kind: "command", shell: "powershell", command: "gci" } },
  ])
})

test("guard: a command or path too long to send goes as oversized, so Got6 still decides", async () => {
  const seen: Seen[] = []
  await startServer({ deny: "Too long." }, seen)
  const env = { GOT6_PANE_ID: "w1:p1" }
  const long = await runHook(GUARD, env, { ...EDIT, tool_name: "Bash", tool_input: { command: `ls ${"a".repeat(60_000)}` } })
  expect(JSON.parse(long.stdout).hookSpecificOutput.permissionDecision).toBe("deny")
  await runHook(GUARD, env, { ...EDIT, tool_input: { file_path: "a".repeat(60_000) } })
  expect(seen.map((entry) => entry.body)).toEqual([
    { paneId: "w1:p1", cwd: "C:/work/invented", action: { kind: "oversized", tool: "command" } },
    { paneId: "w1:p1", cwd: "C:/work/invented", action: { kind: "oversized", tool: "edit" } },
  ])
})

test("guard: allows silently outside an agent pane, for other tools, and when Got6 is down", async () => {
  const seen: Seen[] = []
  expect((await runHook(GUARD, { GOT6_PANE_ID: "w1:p1" }, EDIT)).stdout).toBe("")
  await startServer({ deny: "no" }, seen)
  expect((await runHook(GUARD, {}, EDIT)).stdout).toBe("")
  expect((await runHook(GUARD, { GOT6_PANE_ID: "w1:p1" }, { ...EDIT, tool_name: "Read", tool_input: { file_path: "a" } })).stdout).toBe("")
  expect(seen).toHaveLength(0)
})

test("guard: an agent in a plain space folder is denied writes in its repos when Got6 cannot answer", async () => {
  const repo = path.join(home, "Acme", "api")
  const space = path.join(home, "spaces", "shop")
  await mkdir(repo, { recursive: true })
  await mkdir(space, { recursive: true })
  const env = { GOT6_PANE_ID: "w1:p1", GOT6_FOLDER_AGENT: "1", GOT6_GUARDED_DIRS: JSON.stringify([repo]) }
  const inSpace = { ...EDIT, cwd: space }
  const decision = async (input: unknown, extra: Record<string, string> = {}) => {
    const out = (await runHook(GUARD, { ...env, ...extra }, input)).stdout
    return out === "" ? "allow" : (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string)
  }
  // No server.json: Got6 is down.
  const winCase = process.platform === "win32" ? repo.toUpperCase() : repo
  expect(await decision({ ...inSpace, tool_input: { file_path: path.join(winCase, "src", "a.ts") } })).toBe("Got6 is not reachable; try again.")
  expect(await decision({ ...inSpace, tool_input: { file_path: "notes.md" } })).toBe("allow")
  expect(await decision({ ...inSpace, tool_name: "Bash", tool_input: { command: `rm -rf ${repo.replace(/\\/g, "/")}//src` } })).toBe("Got6 is not reachable; try again.")
  expect(await decision({ ...inSpace, cwd: repo, tool_name: "Bash", tool_input: { command: "npm install" } })).toBe("Got6 is not reachable; try again.")
  expect(await decision({ ...inSpace, tool_name: "Bash", tool_input: { command: "npm test" } })).toBe("allow")
  // Other runs keep failing open.
  expect(await decision({ ...inSpace, tool_input: { file_path: path.join(repo, "a.ts") } }, { GOT6_FOLDER_AGENT: "" })).toBe("allow")
  // A server error is no answer either; a real answer wins.
  const failing = createServer((_req, res) => {
    res.statusCode = 500
    res.end()
  })
  server = failing
  await new Promise<void>((resolve) => failing.listen(0, "127.0.0.1", resolve))
  const address = failing.address() as AddressInfo
  await writeFile(path.join(home, "server.json"), JSON.stringify({ port: address.port, hookToken: TOKEN }))
  expect(await decision({ ...inSpace, tool_input: { file_path: path.join(repo, "a.ts") } })).toBe("Got6 is not reachable; try again.")
  await new Promise<void>((resolve) => failing.close(() => resolve()))
  await startServer(null, [])
  expect(await decision({ ...inSpace, tool_input: { file_path: path.join(repo, ".claude", "worktrees", "fixer", "a.ts") } })).toBe("allow")
})

test("enter: posts the new cwd and hands Got6's context to the agent", async () => {
  const seen: Seen[] = []
  await startServer({ context: "Worktree set up." }, seen)
  const result = await runHook(ENTER, { GOT6_PANE_ID: "w1:p1" }, ENTERED)
  expect(JSON.parse(result.stdout)).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Worktree set up." } })
  expect(seen[0].url).toBe("/api/hook/worktree")
  expect(seen[0].body).toEqual({ paneId: "w1:p1", cwd: "C:/work/invented/.claude/worktrees/fixer" })
})

test("GOT6_HOOK_HOME, set on every run, wins over GOT6_HOME; without either, ~/.got6", async () => {
  const seen: Seen[] = []
  await startServer({ deny: "Not yet." }, seen)
  const result = await runHook(GUARD, { GOT6_PANE_ID: "pp-1", GOT6_HOOK_HOME: home, GOT6_HOME: path.join(home, "missing") }, EDIT)
  expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("deny")
  expect((await runHook(GUARD, { GOT6_PANE_ID: "pp-1", GOT6_HOME: " " }, EDIT)).stdout).toBe("")
  await mkdir(path.join(home, ".got6"))
  await writeFile(path.join(home, ".got6", "server.json"), await readFile(path.join(home, "server.json"), "utf8"))
  const fallback = await runHook(GUARD, { GOT6_PANE_ID: "pp-1", GOT6_HOME: " " }, EDIT)
  expect(JSON.parse(fallback.stdout).hookSpecificOutput.permissionDecision).toBe("deny")
})

test("enter: ignores other tools and a failed call", async () => {
  const seen: Seen[] = []
  await startServer({ context: "x" }, seen)
  expect((await runHook(ENTER, { GOT6_PANE_ID: "w1:p1" }, { ...ENTERED, tool_name: "Bash" })).stdout).toBe("")
  expect((await runHook(ENTER, { GOT6_PANE_ID: "w1:p1" }, { ...ENTERED, tool_response: "Error: not a git repo" })).stdout).toBe("")
  expect(seen).toHaveLength(0)
})
