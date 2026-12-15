import path from "node:path"
import { expect, test } from "vitest"
import { describeChecks, findOnPath, runCheck, runChecks, withTimeout, type CheckFacts } from "../../src/server/settings/setupChecks.js"

const winDirs = ["C:\\tools", "C:\\bin"]

test("finds a program on PATH by its file only, trying PATHEXT on Windows", async () => {
  // Windows file names ignore case.
  const files = new Set([path.win32.join("C:\\bin", "claude.exe"), path.win32.join("C:\\tools", "git.cmd")].map((file) => file.toLowerCase()))
  const exists = async (file: string) => files.has(file.toLowerCase())
  const env = { Path: winDirs.join(";"), PATHEXT: ".COM;.EXE;.CMD" }
  expect(await findOnPath("claude", env, "win32", exists)).toBe(path.win32.join("C:\\bin", "claude.EXE"))
  expect(await findOnPath("git", env, "win32", exists)).toBe(path.win32.join("C:\\tools", "git.CMD"))
  expect(await findOnPath("gh", env, "win32", exists)).toBeNull()
})

test("on other systems the bare name is looked for in each PATH folder", async () => {
  const exists = async (file: string) => file === path.posix.join("/usr/local/bin", "claude")
  expect(await findOnPath("claude", { PATH: "/usr/bin:/usr/local/bin" }, "linux", exists)).toBe("/usr/local/bin/claude")
  expect(await findOnPath("claude", {}, "linux", exists)).toBeNull()
  expect(await findOnPath("claude", { PATH: "::" }, "linux", exists)).toBeNull()
})

const allGood: CheckFacts = { claudeFound: true, ghFound: true, ghSignedIn: true, gitFound: true }

test("everything found reads as ok with nothing to fix", () => {
  const checks = describeChecks(allGood, "win32")
  expect(checks.map((check) => [check.id, check.ok])).toEqual([
    ["claude", true],
    ["gh", true],
    ["git", true],
  ])
  expect(checks.every((check) => check.fix === null && check.command === null)).toBe(true)
})

test("each missing piece gets one line to fix it and a command where there is one", () => {
  const checks = describeChecks({ claudeFound: false, ghFound: true, ghSignedIn: false, gitFound: false }, "win32")
  const byId = new Map(checks.map((check) => [check.id, check]))
  expect(byId.get("claude")).toMatchObject({ ok: false, text: "claude not found on PATH." })
  expect(byId.get("claude")?.command).toContain("install")
  expect(byId.get("gh")).toMatchObject({ ok: false, text: "gh is not signed in.", command: "gh auth login" })
  expect(byId.get("git")).toMatchObject({ ok: false, command: "winget install --id Git.Git -e" })
  for (const check of checks) expect(check.fix).not.toBeNull()
})

test("runChecks only looks for files and asks gh for its auth status", async () => {
  const ghCalls: string[][] = []
  const facts = await runChecks({
    find: async (name) => (name === "gh" || name === "git" || name === "claude" ? `/bin/${name}` : null),
    gh: async (args) => {
      ghCalls.push(args)
      return { code: 1, stdout: "", stderr: "not logged in", missing: false }
    },
  })
  expect(facts).toEqual({ claudeFound: true, ghFound: true, ghSignedIn: false, gitFound: true })
  expect(ghCalls).toEqual([["auth", "status"]])
})

test("gh missing is never asked", async () => {
  let asked = false
  const facts = await runChecks({
    find: async () => null,
    gh: async () => {
      asked = true
      return { code: 0, stdout: "", stderr: "", missing: false }
    },
  })
  expect(facts).toMatchObject({ ghFound: false, ghSignedIn: false })
  expect(asked).toBe(false)
})

const never = <T,>() => new Promise<T>(() => undefined)

test("a stuck gh does not hold up the checks", async () => {
  const facts = await runChecks({ find: async (name) => `/bin/${name}`, gh: never, ghTimeoutMs: 5 })
  expect(facts).toEqual({ claudeFound: true, ghFound: true, ghSignedIn: null, gitFound: true })
  const gh = describeChecks(facts, "win32").find((check) => check.id === "gh")
  expect(gh).toMatchObject({ ok: false, text: "gh did not answer in time.", command: "gh auth status" })
})

test("runCheck runs only what its own check needs", async () => {
  const found: string[] = []
  const deps = {
    find: async (name: string) => {
      found.push(name)
      return name === "git" ? "/bin/git" : null
    },
    gh: async () => ({ code: 0, stdout: "", stderr: "", missing: false }),
  }
  expect(await runCheck("git", deps, "linux")).toMatchObject({ id: "git", ok: true })
  expect(await runCheck("claude", deps, "linux")).toMatchObject({ id: "claude", ok: false })
  expect(found).toEqual(["git", "claude"])
  expect(await runCheck("gh", deps, "linux")).toMatchObject({ id: "gh", ok: false, text: "gh not found." })
})

test("claude found is checked for a sign-in when that can be told", async () => {
  const gh = async () => ({ code: 0, stdout: "", stderr: "", missing: false })
  const deps = (signedIn: boolean | null) => ({ find: async (name: string) => `/bin/${name}`, gh, claudeSignedIn: async () => signedIn })
  expect(await runCheck("claude", deps(true), "linux")).toMatchObject({ ok: true, text: "claude is signed in." })
  expect(await runCheck("claude", deps(false), "linux")).toMatchObject({ ok: false, text: "claude is not signed in.", command: "claude" })
  expect(await runCheck("claude", deps(null), "linux")).toMatchObject({ ok: true, text: "claude found on PATH." })
  let asked = false
  const missing = {
    find: async () => null,
    gh,
    claudeSignedIn: async () => {
      asked = true
      return true
    },
  }
  expect(await runCheck("claude", missing, "linux")).toMatchObject({ ok: false, text: "claude not found on PATH." })
  expect(asked).toBe(false)
})

test("withTimeout gives the fallback only when the work is late", async () => {
  expect(await withTimeout(Promise.resolve("on time"), 50, "late")).toBe("on time")
  expect(await withTimeout(never<string>(), 5, "late")).toBe("late")
})

test("claude passes only when Got6 can start it; a lone .cmd it cannot run says so", async () => {
  const gh = async () => ({ code: 0, stdout: "", stderr: "", missing: false })
  const deps = (runnable: "found" | "missing" | "refused") => ({ find: async (name: string) => `C:\\npm\\${name}.cmd`, runnable: () => runnable, gh })
  expect(await runCheck("claude", deps("refused"), "win32")).toMatchObject({ ok: false, text: "claude is only a .cmd file here, which Got6 cannot start.", command: "irm https://claude.ai/install.ps1 | iex" })
  expect(await runCheck("claude", deps("missing"), "win32")).toMatchObject({ ok: false, text: "claude not found on PATH." })
  expect(await runCheck("claude", deps("found"), "win32")).toMatchObject({ ok: true })
  expect((await runChecks(deps("refused"))).claudeFound).toBe(false)
})
