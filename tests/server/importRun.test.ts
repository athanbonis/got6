import { expect, test } from "vitest"
import { mapPool } from "../../src/server/core/pool.js"
import { runFinder } from "../../src/server/repos/importRun.js"
import { sourceTasks, type SourceResult } from "../../src/server/repos/importSources.js"
import { herdrResult } from "../../src/server/repos/importHerdr.js"
import { tmuxResult } from "../../src/server/repos/importTmux.js"
import type { ToolReader } from "../../src/server/core/readTool.js"
import type { FoundProject, SourceId, SourceItem } from "../../src/shared/foundProjects.js"
import type { FoundSnapshot } from "../../src/shared/foundSnapshot.js"

const NOW = 1_800_000_000_000
const item = (source: SourceId, folder: string): SourceItem => ({ source, folder, name: null, lastUsed: NOW, seen: [], chips: [], place: null })
const ok = (items: SourceItem[] = []): SourceResult => ({ items, availability: "installed", note: null })
const project = (item: SourceItem): FoundProject => ({ name: item.folder, repo: null, folder: item.folder, lastUsed: NOW, seen: [], notes: [], state: "new", source: item.source, place: null, chips: [], fold: null })
const later = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms))
const collect = async (run: AsyncGenerator<FoundSnapshot>): Promise<FoundSnapshot[]> => {
  const out: FoundSnapshot[] = []
  for await (const snapshot of run) out.push(snapshot)
  return out
}

test("pool: results keep their order and no more than the limit run at once", async () => {
  let running = 0
  let most = 0
  const out = await mapPool([30, 5, 20, 1, 10, 2], 2, async (ms) => {
    running++
    most = Math.max(most, running)
    await later(ms, null)
    running--
    return ms * 2
  })
  expect(out).toEqual([60, 10, 40, 2, 20, 4])
  expect(most).toBe(2)
  expect(await mapPool([], 4, async (n: number) => n)).toEqual([])
})

test("a run sends a snapshot as each source finishes, fastest first, and the last says done", async () => {
  const tasks: Record<SourceId, () => Promise<SourceResult>> = {
    herdr: () => later(5, { items: [], availability: "not_running", note: null }),
    orca: () => later(5, { items: [], availability: "not_installed", note: null }),
    tmux: () => later(40, ok([item("tmux", "/w/t")])),
    git: () => later(120, ok([item("git", "/w/g")])),
    history: () => later(1, ok([item("history", "/w/h")])),
  }
  const snapshots = await collect(runFinder({ tasks, resolve: async (items) => items.map(project) }))
  const [first, ...rest] = snapshots
  expect(first?.projects).toEqual([])
  expect(Object.values(first?.sources ?? {}).every((state) => state.kind === "searching")).toBe(true)
  expect(snapshots.map((s) => s.done)).toEqual([...snapshots.slice(0, -1).map(() => false), true])
  // History answered first: its row is out before tmux's and git's.
  const withHistory = snapshots.findIndex((s) => s.projects.some((p) => p.source === "history"))
  const withTmux = snapshots.findIndex((s) => s.projects.some((p) => p.source === "tmux"))
  const withGit = snapshots.findIndex((s) => s.projects.some((p) => p.source === "git"))
  expect(withHistory).toBeGreaterThan(0)
  expect(withHistory).toBeLessThan(withTmux)
  expect(withTmux).toBeLessThan(withGit)
  const last = snapshots.at(-1)
  expect(last?.sources).toEqual({ herdr: { kind: "not_running" }, orca: { kind: "not_installed" }, tmux: { kind: "found", count: 1 }, git: { kind: "found", count: 1 }, history: { kind: "found", count: 1 } })
  expect(last?.projects.map((p) => p.source).sort()).toEqual(["git", "history", "tmux"])
})

test("a slow source is cut off at the limit and shows as not answering; the rest are not held up", async () => {
  const tasks: Record<SourceId, () => Promise<SourceResult>> = { herdr: () => later(5000, ok([item("herdr", "/w/h")])), orca: async () => ok(), tmux: async () => ok(), git: async () => ok(), history: async () => ok([item("history", "/w/a")]) }
  const started = Date.now()
  const snapshots = await collect(runFinder({ tasks, resolve: async (items) => items.map(project), limitMs: 60 }))
  expect(Date.now() - started).toBeLessThan(1000)
  const last = snapshots.at(-1)
  expect(last?.done).toBe(true)
  expect(last?.sources.herdr).toEqual({ kind: "not_running" })
  expect(last?.projects.map((p) => p.source)).toEqual(["history"])
})

test("a throwing task or a failing look keeps what was found; a source note comes with its snapshot", async () => {
  let calls = 0
  const tasks: Record<SourceId, () => Promise<SourceResult>> = {
    herdr: () => Promise.reject(new Error("boom")),
    orca: async () => ({ items: [], availability: "not_running", note: "Orca did not answer." }),
    tmux: () => later(30, ok([item("tmux", "/w/t")])),
    git: async () => ok(),
    history: async () => ok([item("history", "/w/h")]),
  }
  const snapshots = await collect(runFinder({ tasks, resolve: async (items) => (++calls === 1 ? items.map(project) : Promise.reject(new Error("git died"))) }))
  const last = snapshots.at(-1)
  expect(last?.done).toBe(true)
  expect(last?.sources.herdr).toEqual({ kind: "not_running" })
  expect(last?.notes).toEqual(["Orca did not answer."])
  expect(last?.projects.map((p) => p.source)).toEqual(["history"])
})

test("herdr: found, installed but not running, and not installed are told apart", async () => {
  const workspaces = JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "shop", pane_count: 1 }] } })
  const panes = JSON.stringify({ result: { panes: [{ workspace_id: "w1", cwd: "/w/shop", pane_id: "w1:p1" }] } })
  const running: ToolReader = async (_p, args) => (args[0] === "workspace" ? workspaces : args[0] === "pane" ? panes : "herdr 0.9.1")
  const found = await herdrResult(running, NOW, "linux")
  expect(found.state).toBe("found")
  expect(found.items.map((i) => i.folder)).toEqual(["/w/shop"])
  const down: ToolReader = async (_p, args) => (args[0] === "--version" ? "herdr 0.9.1" : null)
  expect(await herdrResult(down, NOW, "linux")).toEqual({ items: [], state: "not_running" })
  expect(await herdrResult(async () => null, NOW, "linux")).toEqual({ items: [], state: "not_installed" })
})

test("herdr's two list reads start together, not one after the other", async () => {
  const log: string[] = []
  const read: ToolReader = async (_p, args) => {
    log.push(`start ${args[0]}`)
    await later(20, null)
    log.push(`end ${args[0]}`)
    return null
  }
  await herdrResult(read, NOW, "linux")
  expect(log.slice(0, 2)).toEqual(["start workspace", "start pane"])
})

test("tmux: no server running is told from not installed", async () => {
  expect((await tmuxResult(async (_p, args) => (args[0] === "-V" ? "tmux 3.5" : null))).state).toBe("not_running")
  expect((await tmuxResult(async () => null)).state).toBe("not_installed")
})

test("source tasks: each source reports whether it could be asked, and Orca is not asked without a launcher check", async () => {
  const tasks = sourceTasks({ read: async () => null, gitFolders: { homedir: "/home/ada", subfolders: async () => [], hasGit: async () => false, git: async () => ({ code: 1, stdout: "", stderr: "" }) }, history: async () => [], now: () => NOW })
  expect((await tasks.herdr()).availability).toBe("not_installed")
  expect((await tasks.orca()).availability).toBe("not_installed")
  expect((await tasks.tmux()).availability).toBe("not_installed")
  expect((await tasks.git()).availability).toBe("installed")
  expect((await tasks.history()).availability).toBe("installed")
})
