import { expect, test } from "vitest"
import { createScopeWrap, ownServiceUnit, scopeArgv, scopeSkipReason, underUserSystemd, type ScopeDeps } from "../../src/server/engine/agentScope.js"

const CGROUP = "0::/user.slice/user-1000.slice/user@1000.service/app.slice/got6.service\n"

function deps(over: Partial<ScopeDeps> = {}) {
  const probes: string[][] = []
  const logs: string[] = []
  const d: ScopeDeps = {
    platform: "linux",
    env: { INVOCATION_ID: "abc" },
    cgroup: CGROUP,
    hasSystemdRun: true,
    probe: (command, args) => (probes.push([command, ...args]), true),
    log: (m) => logs.push(m),
    pid: 42,
    ...over,
  }
  return { d, probes, logs }
}

test("user manager detection reads the cgroup", () => {
  expect(underUserSystemd(CGROUP)).toBe(true)
  expect(underUserSystemd("0::/system.slice/got6.service\n")).toBe(false)
  expect(underUserSystemd(null)).toBe(false)
})

test("each missing condition gives a reason", () => {
  const ok = deps().d
  expect(scopeSkipReason(ok)).toBeNull()
  expect(scopeSkipReason({ ...ok, platform: "darwin" })).toBe("not Linux")
  expect(scopeSkipReason({ ...ok, env: {} })).toBe("not started by systemd")
  expect(scopeSkipReason({ ...ok, env: { INVOCATION_ID: "abc", GOT6_NO_SCOPES: "1" } })).toContain("GOT6_NO_SCOPES")
  expect(scopeSkipReason({ ...ok, cgroup: null })).toBe("not under a systemd user manager")
  expect(scopeSkipReason({ ...ok, hasSystemdRun: false })).toBe("systemd-run not found")
})

test("the argv keeps the command and arguments after --", () => {
  expect(scopeArgv("u", "claude", ["-p", "x y"])).toEqual({ command: "systemd-run", args: ["--user", "--scope", "--quiet", "--collect", "--unit=u", "--", "claude", "-p", "x y"] })
})

test("wraps with a unique unit per process and probes once", () => {
  const { d, probes, logs } = deps()
  const wrap = createScopeWrap(d)
  const a = wrap("claude", ["a"])
  const b = wrap("claude", ["b"])
  expect(a.command).toBe("systemd-run")
  expect(a.args).toContain("--unit=got6-agent-42-1")
  expect(b.args).toContain("--unit=got6-agent-42-2")
  expect(probes).toHaveLength(1)
  expect(logs).toEqual([])
})

test("a failing probe falls back to the plain command and logs once", () => {
  const { d, logs, probes } = deps({ probe: () => false })
  const wrap = createScopeWrap(d)
  expect(wrap("claude", ["a"])).toEqual({ command: "claude", args: ["a"] })
  expect(wrap("claude", ["b"])).toEqual({ command: "claude", args: ["b"] })
  expect(logs).toHaveLength(1)
  expect(probes).toEqual([])
})

test("outside systemd nothing is probed and nothing is logged", () => {
  const { d, probes, logs } = deps({ env: {} })
  expect(createScopeWrap(d)("codex", [])).toEqual({ command: "codex", args: [] })
  expect(probes).toEqual([])
  expect(logs).toEqual([])
})

test("the opt-out is logged and skips the probe", () => {
  const { d, probes, logs } = deps({ env: { INVOCATION_ID: "x", GOT6_NO_SCOPES: "1" } })
  expect(createScopeWrap(d)("codex", []).command).toBe("codex")
  expect(probes).toEqual([])
  expect(logs).toHaveLength(1)
})

test("the scope is bound to Got6's own service, never to the user manager", () => {
  expect(ownServiceUnit(CGROUP)).toBe("got6.service")
  expect(ownServiceUnit("0::/user.slice/user-1000.slice/user@1000.service\n")).toBeNull()
  expect(ownServiceUnit("0::/user.slice/user-1000.slice/session-2.scope\n")).toBeNull()
  expect(ownServiceUnit(null)).toBeNull()
  const { d, probes } = deps()
  expect(createScopeWrap(d)("claude", ["a"]).args).toContain("--property=BindsTo=got6.service")
  expect(probes[0]).toContain("--property=BindsTo=got6.service")
  expect(scopeArgv("u", "x", [], "got6.service").args.indexOf("--property=BindsTo=got6.service")).toBeLessThan(scopeArgv("u", "x", [], "got6.service").args.indexOf("--"))
})
