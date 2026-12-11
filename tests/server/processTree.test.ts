import { expect, test } from "vitest"
import type { ProcInfo } from "../../src/server/processes/processList.js"
import { shortCommand } from "../../src/shared/shortCommand.js"
import { descendantsOf, leftoversOf, topLevel, treeOf } from "../../src/server/processes/processTree.js"

const T0 = 1_000_000_000_000
const proc = (pid: number, ppid: number, secs: number, name: string, command = name): ProcInfo => ({ pid, ppid, startMs: T0 + secs * 1000, name, command })
const engine = proc(1, 0, 0, "claude.exe")
const NOW = T0 + 3_600_000

test("descendants follow parents, and skip a child older than its parent (reused parent id)", () => {
  const list = [engine, proc(2, 1, 5, "a"), proc(3, 2, 6, "b"), proc(4, 1, -100, "old child of a reused id"), proc(9, 8, 5, "stranger")]
  expect(descendantsOf(list, engine).map((p) => p.pid)).toEqual([2, 3])
})

test("the engine's launch-time children and their children are not leftovers", () => {
  const list = [engine, proc(2, 1, 3, "node.exe", "node mcp-server.js"), proc(3, 2, 4, "node.exe", "node inner.js"), proc(4, 1, 600, "node.exe", "node vite.js")]
  const found = leftoversOf(descendantsOf(list, engine), engine, [], NOW)
  expect(found.map((p) => p.pid)).toEqual([4])
})

test("a late MCP server child is the engine's, and its children too", () => {
  const list = [engine, proc(2, 1, 900, "npx.cmd", "npx @modelcontextprotocol/server-x"), proc(3, 2, 901, "node.exe", "node x.js")]
  expect(leftoversOf(descendantsOf(list, engine), engine, [], NOW)).toEqual([])
})

test("shells and young quiet processes are not leftovers; a listening one is, whatever its age", () => {
  const list = [engine, proc(2, 1, 900, "bash.exe"), proc(3, 2, 901, "node.exe", "node dev.js"), proc(4, 1, 3590, "node.exe", "node quick.js"), proc(5, 1, 3590, "node.exe", "node serve.js")]
  const found = leftoversOf(descendantsOf(list, engine), engine, [{ pid: 5, port: 4000 }], NOW)
  expect(found.map((p) => p.pid).sort()).toEqual([3, 5])
})

test("top level keeps roots only; tree lists children first", () => {
  const list = [engine, proc(2, 1, 900, "npm.cmd"), proc(3, 2, 901, "node.exe")]
  const found = descendantsOf(list, engine)
  expect(topLevel(found).map((p) => p.pid)).toEqual([2])
  expect(treeOf(list, found[0]).map((p) => p.pid)).toEqual([3, 2])
})

test("short command names", () => {
  expect(shortCommand("node C:\\app\\node_modules\\vite\\bin\\vite.js --port 5173")).toBe("vite")
  expect(shortCommand("npm run dev")).toBe("dev")
  expect(shortCommand('"C:\\Program Files\\python\\python.exe" -m http.server 8000')).toBe("http.server")
  expect(shortCommand("/usr/bin/uvicorn app:app")).toBe("uvicorn")
})

test("a dev server started early through the agent's shell is still a leftover", () => {
  const list = [engine, proc(2, 1, 5, "bash.exe"), proc(3, 2, 6, "node.exe", "node vite.js")]
  const found = leftoversOf(descendantsOf(list, engine), engine, [{ pid: 3, port: 5173 }], NOW)
  expect(found.map((p) => p.pid)).toEqual([3])
})
