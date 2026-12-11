import { expect, test } from "vitest"
import { killTreeSync, runAll, type TreeKillDeps } from "../../src/server/processes/treeKill.js"

function fake(platform: NodeJS.Platform, failing: { run?: boolean; group?: boolean; pid?: boolean } = {}) {
  const ran: { command: string; args: readonly string[] }[] = []
  const signalled: { pid: number; signal: NodeJS.Signals }[] = []
  const deps: TreeKillDeps = {
    platform,
    runSync: (command, args) => {
      ran.push({ command, args })
      if (failing.run) throw new Error("no taskkill")
    },
    signal: (pid, signal) => {
      signalled.push({ pid, signal })
      if (pid < 0 && failing.group) throw new Error("ESRCH")
      if (pid > 0 && failing.pid) throw new Error("ESRCH")
    },
  }
  return { deps, ran, signalled }
}

test("on Windows the tree is ended with taskkill /T /F and an argument array", () => {
  const { deps, ran, signalled } = fake("win32")
  killTreeSync(4321, deps)
  expect(ran).toEqual([{ command: "taskkill", args: ["/pid", "4321", "/T", "/F"] }])
  expect(signalled).toEqual([])
})

test("elsewhere the process group gets SIGTERM; the pid alone only when that fails", () => {
  const group = fake("linux")
  killTreeSync(4321, group.deps)
  expect(group.signalled).toEqual([{ pid: -4321, signal: "SIGTERM" }])
  const single = fake("darwin", { group: true })
  killTreeSync(4321, single.deps)
  expect(single.signalled).toEqual([
    { pid: -4321, signal: "SIGTERM" },
    { pid: 4321, signal: "SIGTERM" },
  ])
})

test("never throws, and does nothing without a real pid", () => {
  expect(() => killTreeSync(1, fake("win32", { run: true }).deps)).not.toThrow()
  expect(() => killTreeSync(1, fake("linux", { group: true, pid: true }).deps)).not.toThrow()
  for (const pid of [undefined, 0, -5, 1.5]) {
    const win = fake("win32")
    const nix = fake("linux")
    killTreeSync(pid, win.deps)
    killTreeSync(pid, nix.deps)
    expect([...win.ran, ...nix.signalled]).toEqual([])
  }
})

test("runAll runs every step even when one throws", () => {
  const done: string[] = []
  runAll([
    () => done.push("a"),
    () => {
      throw new Error("boom")
    },
    () => done.push("c"),
  ])
  expect(done).toEqual(["a", "c"])
})
