import path from "node:path"
import { expect, test } from "vitest"
import { describeChecks, findOnPath, runCheck, runChecks, withTimeout, type CheckDeps, type CheckFacts } from "../../src/server/settings/setupChecks.js"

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
  expect(byId.get("claude")).toMatchObject({ state: "missing", optional: true, ok: true, text: "claude not found on PATH." })
  expect(byId.get("claude")?.command).toContain("install")
  expect(byId.get("gh")).toMatchObject({ ok: false, text: "gh is not signed in.", command: "gh auth login" })
  expect(byId.get("git")).toMatchObject({ ok: true, command: "winget install --id Git.Git -e --source winget" })
  for (const check of checks) expect(check.fix).not.toBeNull()
})

test("runChecks only looks for files and asks gh for its auth status", async () => {
  const ghCalls: string[][] = []
  const facts = await runChecks({
    find: async (name) => (name === "gh" || name === "git" || name === "claude" ? `/bin/${name}` : null),
    gh: async (args) => {
      ghCalls.push(args)
      return { code: 0, stdout: JSON.stringify({ hosts: {} }), stderr: "", missing: false }
    },
  })
  expect(facts).toEqual({ claudeFound: true, ghFound: true, ghSignedIn: false, gitFound: true })
  expect(ghCalls).toEqual([["auth", "status", "--json", "hosts"]])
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
  expect(gh).toMatchObject({ ok: false, text: "gh could not check its sign-in.", command: "gh auth status" })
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
  expect(await runCheck("claude", deps, "linux")).toMatchObject({ id: "claude", state: "missing", optional: true, ok: true })
  expect(found).toEqual(["git", "claude"])
  // gh is optional: not installed is not a problem.
  expect(await runCheck("gh", deps, "linux")).toMatchObject({ id: "gh", state: "missing", optional: true, ok: true, text: "gh not installed. Optional: adds PR and CI status." })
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
  expect(await runCheck("claude", missing, "linux")).toMatchObject({ state: "missing", optional: true, ok: true, text: "claude not found on PATH." })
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
  expect(await runCheck("claude", deps("missing"), "win32")).toMatchObject({ state: "missing", optional: true, ok: true, text: "claude not found on PATH." })
  expect(await runCheck("claude", deps("found"), "win32")).toMatchObject({ ok: true })
  expect((await runChecks(deps("refused"))).claudeFound).toBe(false)
})

const signedInJson = JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, host: "github.com", login: "octo-cat" }] } })
const ghAnswers = (user: string, calls: string[][] = []) => async (args: string[]) => {
  calls.push(args)
  return { code: 0, stdout: args[0] === "config" ? user : signedInJson, stderr: "", missing: false }
}
const everything = async (name: string) => `/bin/${name}`

test("the GitHub account comes from gh's config, only when wanted and signed in", async () => {
  const calls: string[][] = []
  const deps = { find: everything, gh: ghAnswers("octo-cat\n", calls) }
  expect((await runCheck("gh", deps, "linux", { account: true })).account).toEqual({ name: "octo-cat", plan: null })
  expect(calls).toEqual([["auth", "status", "--json", "hosts"], ["config", "get", "-h", "github.com", "user"]])
  expect((await runCheck("gh", deps, "linux")).account).toBeNull()
  expect((await runCheck("gh", { ...deps, gh: ghAnswers("not a name!") }, "linux", { account: true })).account).toBeNull()
  // A token in the environment may belong to someone else than the config names.
  expect((await runCheck("gh", { ...deps, ghTokenInEnv: true }, "linux", { account: true })).account).toBeNull()
})

test("the Claude account is asked only when wanted, and a failed answer changes nothing", async () => {
  let asked = 0
  const deps = (signedIn: boolean | null, answer: { loggedIn: boolean; email: string | null; plan: string | null } | null) => ({
    find: everything,
    gh: ghAnswers(""),
    claudeSignedIn: async () => signedIn,
    claudeAccount: async () => {
      asked++
      return answer
    },
  })
  const me = { loggedIn: true, email: "a@example.com", plan: "max" }
  expect((await runCheck("claude", deps(true, me), "linux")).account).toBeNull()
  expect((await runCheck("claude", deps(false, me), "linux", { account: true })).state).toBe("sign-in")
  expect(asked).toBe(0)
  expect(await runCheck("claude", deps(true, me), "linux", { account: true })).toMatchObject({ state: "ready", account: { name: "a@example.com", plan: "max" } })
  expect(await runCheck("claude", deps(true, null), "linux", { account: true })).toMatchObject({ state: "ready", text: "claude is signed in.", account: null })
  // macOS: the files can't tell, so Claude's own answer does.
  expect(await runCheck("claude", deps(null, { loggedIn: false, email: null, plan: null }), "darwin", { account: true })).toMatchObject({ state: "sign-in", ok: false })
})

test("each state is its own: missing needed, missing optional, signed out, no answer, cannot run", async () => {
  const none = { find: async () => null, gh: ghAnswers("") }
  expect(await runCheck("git", none, "linux")).toMatchObject({ state: "missing", optional: true, ok: true, text: "git not found. Needed for repo spaces." })
  expect(await runCheck("codex", none, "linux")).toMatchObject({ state: "missing", optional: true, ok: true })
  expect(await runCheck("codex", { ...none, find: everything, codexSignedIn: async () => false }, "linux")).toMatchObject({ state: "sign-in", optional: true, ok: false })
  expect(await runCheck("gh", { find: everything, gh: never, ghTimeoutMs: 5 }, "linux")).toMatchObject({ state: "no-answer", ok: false })
  expect(await runCheck("claude", { ...none, runnable: () => "refused" as const }, "win32")).toMatchObject({ state: "failed", ok: false })
})

// gh auth status calls a 403 rate limit "token invalid" and exits 1; its JSON form keeps the real error.
const ghSays = (result: { code: number; stdout: string; stderr: string; missing?: boolean }) => async () => ({ missing: false, ...result })
const account = (state: string, error?: string) => JSON.stringify({ hosts: { "github.com": [{ state, error, active: true, host: "github.com", login: "octo-cat" }] } })

test("a rate limit, a network error or a gh that fails is not a missing gh or a sign-out", async () => {
  const check = (gh: CheckDeps["gh"]) => runCheck("gh", { find: everything, gh }, "linux")
  expect(await check(ghSays({ code: 0, stdout: account("error", "HTTP 403: API rate limit exceeded for user ID 1. (https://api.github.com/)"), stderr: "" }))).toMatchObject({ state: "no-answer" })
  expect(await check(ghSays({ code: 0, stdout: account("error", "dial tcp: lookup api.github.com: no such host"), stderr: "" }))).toMatchObject({ state: "no-answer" })
  expect(await check(ghSays({ code: 0, stdout: account("timeout"), stderr: "" }))).toMatchObject({ state: "no-answer" })
  expect(await check(ghSays({ code: 1, stdout: "", stderr: "signal: killed" }))).toMatchObject({ state: "no-answer" })
  expect(await check(async () => Promise.reject(new Error("spawn EAGAIN")))).toMatchObject({ state: "no-answer" })
  // What really is a sign-out or a missing gh still says so.
  expect(await check(ghSays({ code: 0, stdout: account("error", "HTTP 401: Bad credentials (https://api.github.com/)"), stderr: "" }))).toMatchObject({ state: "sign-in" })
  expect(await check(ghSays({ code: 0, stdout: account("success"), stderr: "" }))).toMatchObject({ state: "ready" })
  expect(await check(ghSays({ code: 1, stdout: "", stderr: "", missing: true }))).toMatchObject({ state: "missing" })
})

test("a gh too old for --json is asked the plain way", async () => {
  const calls: string[][] = []
  const gh = async (args: string[]) => {
    calls.push(args)
    return args.includes("--json") ? { code: 1, stdout: "", stderr: "unknown flag: --json", missing: false } : { code: 0, stdout: "", stderr: "", missing: false }
  }
  expect(await runCheck("gh", { find: everything, gh }, "linux")).toMatchObject({ state: "ready" })
  expect(calls).toEqual([["auth", "status", "--json", "hosts"], ["auth", "status"]])
})
