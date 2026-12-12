import { expect, test } from "vitest"
import path from "node:path"
import { doneMessage, installSource, outputTail, refuseReason, runUpdate, takeBundled, updateCheckout, upToDate, type UpdateDeps, type UpdateResult } from "../../src/server/updates/update.js"
import { shimEntry } from "../../src/server/shell/programPath.js"

const clean = { isRepo: true, atTop: true, branch: "main", changes: "", runningPort: null }

test("refuses with a plain reason", () => {
  expect(refuseReason(clean)).toBeNull()
  expect(refuseReason({ ...clean, isRepo: false })).toMatch(/not a git checkout/)
  expect(refuseReason({ ...clean, atTop: false })).toMatch(/not a git checkout/)
  expect(refuseReason({ ...clean, branch: "dev" })).toMatch(/branch dev, not main/)
  // Detached is where the stable channel leaves it.
  expect(refuseReason({ ...clean, branch: "HEAD" })).toBeNull()
  expect(refuseReason({ ...clean, changes: " M src/a.ts\n" })).toMatch(/local changes/)
  expect(refuseReason({ ...clean, runningPort: 4517 })).toMatch(/Got6 is running \(port 4517\)/)
})

test("up to date only when the build was made from the current commit", () => {
  expect(upToDate("abc\n", "abc")).toBe(true)
  expect(upToDate("abc", null)).toBe(false)
  expect(upToDate("def", "abc")).toBe(false)
})

test("keeps the last lines of output", () => {
  const text = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\r\n") + "\n"
  expect(outputTail(text).split("\n")).toHaveLength(20)
  expect(outputTail(text, 2)).toBe("line 28\nline 29")
})

test("done message names the commit", () => {
  expect(doneMessage("abc1234 Fix thing\n")).toBe("Updated to abc1234 Fix thing. Start got6 again.")
})

test("finds the JS entry in npm, pnpm and corepack shims", () => {
  const npm = `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\pnpm\\bin\\pnpm.cjs" %*`
  expect(shimEntry(npm, "C:\\npm")).toBe("C:\\npm\\node_modules\\pnpm\\bin\\pnpm.cjs")
  const pnpm = `"%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\pnpm\\bin\\pnpm.mjs" %*`
  expect(shimEntry(pnpm, "C:\\pnpm")).toBe("C:\\pnpm\\global\\5\\node_modules\\pnpm\\bin\\pnpm.mjs")
  const corepack = `"%_prog%"  "%dp0%\\node_modules\\corepack\\dist\\pnpm.js" %*`
  expect(shimEntry(corepack, "C:\\node")).toBe("C:\\node\\node_modules\\corepack\\dist\\pnpm.js")
  expect(shimEntry("@echo off\r\nnode something", "C:\\x")).toBeNull()
})

type Script = Record<string, UpdateResult | UpdateResult[]>

function fakeDeps(script: Script, opts: { port?: number | null; builtFrom?: string | null } = {}) {
  const calls: string[] = []
  const marked: string[] = []
  const printed: string[] = []
  const deps: UpdateDeps = {
    run: async (program, args, cwd) => {
      expect(cwd).toBe("/repo")
      const key = `${program} ${args.join(" ")}`
      calls.push(key)
      const entry = script[key]
      if (Array.isArray(entry)) return entry.shift() ?? { code: 0, output: "" }
      return entry ?? { code: 0, output: "" }
    },
    runningPort: async () => opts.port ?? null,
    builtCommit: () => (opts.builtFrom === undefined ? "aaa" : opts.builtFrom),
    markBuilt: (commit) => void marked.push(commit),
    print: (line) => printed.push(line),
  }
  return { deps, calls, printed, marked }
}

const ok = (output: string): UpdateResult => ({ code: 0, output })

test("pulls, installs, builds, records the build's commit and names it", async () => {
  const { deps, calls, printed, marked } = fakeDeps({
    "git rev-parse --abbrev-ref HEAD": ok("main\n"),
    "git rev-parse HEAD": [ok("aaa\n"), ok("bbb\n")],
    "git log -1 --format=%h %s": ok("bbb1234 New thing\n"),
  })
  expect(await runUpdate("/repo", deps)).toBe(0)
  expect(calls.slice(3)).toEqual([
    "git rev-parse HEAD",
    "git pull --ff-only",
    "git rev-parse HEAD",
    "pnpm install --frozen-lockfile",
    "pnpm build",
    "npm link --force",
    "git log -1 --format=%h %s",
  ])
  expect(printed[0]).toBe("Updating Got6 in /repo")
  expect(printed.at(-1)).toBe("Updated to bbb1234 New thing. Start got6 again.")
  expect(marked).toEqual(["bbb"])
})

test("a colleague on the old name ends with the got6 command linked, after the build", async () => {
  const { deps, calls } = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main\n"), "git rev-parse HEAD": [ok("aaa\n"), ok("bbb\n")], "git log -1 --format=%h %s": ok("bbb1234 Got6\n") })
  expect(await runUpdate("/repo", deps)).toBe(0)
  expect(calls.indexOf("npm link --force")).toBeGreaterThan(calls.indexOf("pnpm build"))
})

test("a failed link does not fail the update; it says the command to run", async () => {
  const { deps, printed, marked } = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main\n"), "git rev-parse HEAD": [ok("aaa\n"), ok("bbb\n")], "git log -1 --format=%h %s": ok("bbb1234 Got6\n"), "npm link --force": { code: 1, output: "EEXIST" } })
  expect(await runUpdate("/repo", deps)).toBe(0)
  expect(marked).toEqual(["bbb"])
  expect(printed.some((line) => line.startsWith("Updated, but the got6 command was not linked. Run `npm link --force` in /repo"))).toBe(true)
  expect(printed.at(-1)).toMatch(/^Updated to bbb1234/)
})

test("an up-to-date build does not relink", async () => {
  const { deps, calls } = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": ok("aaa") })
  expect(await runUpdate("/repo", deps)).toBe(0)
  expect(calls).not.toContain("npm link --force")
})

test("already up to date skips install and build", async () => {
  const { deps, calls, printed } = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": ok("aaa") })
  expect(await runUpdate("/repo", deps)).toBe(0)
  expect(calls.some((c) => c.startsWith("pnpm"))).toBe(false)
  expect(printed.at(-1)).toBe("Already up to date.")
})

test("after a successful update it says when old Got6 entries are in the Claude Code settings; a failed one does not ask", async () => {
  const note = "Old Got6 entries found in settings.json; run got6 setup to remove them."
  let asked = 0
  const settingsNote = async () => {
    asked++
    return [note]
  }
  const done = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main\n"), "git rev-parse HEAD": [ok("aaa\n"), ok("bbb\n")], "git log -1 --format=%h %s": ok("bbb1234 New thing\n") })
  expect(await runUpdate("/repo", { ...done.deps, settingsNote })).toBe(0)
  expect(done.printed.slice(-2)).toEqual(["Updated to bbb1234 New thing. Start got6 again.", note])
  const same = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": ok("aaa") })
  expect(await runUpdate("/repo", { ...same.deps, settingsNote: async () => [] })).toBe(0)
  expect(same.printed.at(-1)).toBe("Already up to date.")
  const failed = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": [ok("aaa"), ok("bbb")], "pnpm build": { code: 1, output: "boom" } })
  expect(await runUpdate("/repo", { ...failed.deps, settingsNote })).toBe(1)
  expect(asked).toBe(1)
})

test("builds when HEAD did not move but there is no build, or the build is from an older commit", async () => {
  for (const builtFrom of [null, "old"]) {
    const { deps, calls, marked } = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": ok("aaa") }, { builtFrom })
    expect(await runUpdate("/repo", deps)).toBe(0)
    expect(calls).toContain("pnpm build")
    expect(marked).toEqual(["aaa"])
  }
})

test("stops at the first failure and shows its output", async () => {
  const { deps, calls, printed } = fakeDeps({
    "git rev-parse --abbrev-ref HEAD": ok("main"),
    "git rev-parse HEAD": [ok("aaa"), ok("bbb")],
    "pnpm install --frozen-lockfile": { code: 1, output: "ERR_PNPM_OUTDATED_LOCKFILE\n" },
  })
  expect(await runUpdate("/repo", deps)).toBe(1)
  expect(calls).not.toContain("pnpm build")
  expect(printed.at(-1)).toBe("pnpm install failed:\nERR_PNPM_OUTDATED_LOCKFILE")
})

test("a failed pull stops before install", async () => {
  const { deps, calls, printed } = fakeDeps({
    "git rev-parse --abbrev-ref HEAD": ok("main"),
    "git pull --ff-only": { code: 128, output: "fatal: Not possible to fast-forward, aborting." },
  })
  expect(await runUpdate("/repo", deps)).toBe(1)
  expect(calls.some((c) => c.startsWith("pnpm"))).toBe(false)
  expect(printed.at(-1)).toMatch(/^git pull failed:\nfatal: Not possible/)
})

test("refuses before pulling when Got6 is running or the tree is dirty", async () => {
  const running = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main") }, { port: 4517 })
  expect(await runUpdate("/repo", running.deps)).toBe(1)
  expect(running.calls).not.toContain("git pull --ff-only")
  expect(running.printed.at(-1)).toMatch(/Got6 is running/)

  // Only changes to tracked files block; untracked folders such as .claude/ never do.
  const dirty = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git status --porcelain --untracked-files=no": ok(" M x\n") })
  expect(await runUpdate("/repo", dirty.deps)).toBe(1)
  expect(dirty.calls).toContain("git status --porcelain --untracked-files=no")
  expect(dirty.calls).not.toContain("git pull --ff-only")

  const notRepo = fakeDeps({ "git rev-parse --show-cdup": { code: 128, output: "fatal: not a git repository" } })
  expect(await runUpdate("/repo", notRepo.deps)).toBe(1)
  expect(notRepo.printed.at(-1)).toMatch(/not a git checkout/)
})

test("stable: fetches tags and checks out the newest vX.Y.Z tag, detached; milestone tags don't count", async () => {
  const { deps, calls, printed } = fakeDeps({
    "git rev-parse --abbrev-ref HEAD": ok("main\n"),
    "git tag --list v*": ok("v1-old\nv0.2.0\nv0.10.1\nv3\nv0.9.9\n"),
    "git rev-parse HEAD": [ok("aaa\n"), ok("ccc\n")],
    "git log -1 --format=%h %s": ok("ccc1234 Release\n"),
  })
  expect(await runUpdate("/repo", { ...deps, channel: "stable" })).toBe(0)
  expect(calls).toContain("git fetch --tags origin")
  expect(calls).toContain("git checkout --detach refs/tags/v0.10.1")
  expect(calls).not.toContain("git pull --ff-only")
  expect(printed).toContain("git checkout v0.10.1")
})

test("stable with no release tag stops before anything changes", async () => {
  const { deps, calls, printed } = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git tag --list v*": ok("v1-old\nv2\n") })
  expect(await runUpdate("/repo", { ...deps, channel: "stable" })).toBe(1)
  expect(calls.some((call) => call.startsWith("git checkout") || call.startsWith("pnpm"))).toBe(false)
  expect(printed.at(-1)).toMatch(/No release yet/)
})

test("latest from a detached stable checkout goes back to main, then pulls", async () => {
  const { deps, calls } = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("HEAD\n"), "git rev-parse HEAD": [ok("aaa"), ok("bbb")] })
  expect(await runUpdate("/repo", { ...deps, channel: "latest" })).toBe(0)
  expect(calls.indexOf("git checkout main")).toBeGreaterThan(-1)
  expect(calls.indexOf("git checkout main")).toBeLessThan(calls.indexOf("git pull --ff-only"))
})

test("a failed build puts the kept build back; a good one drops the copy", async () => {
  const steps: string[] = []
  const backup = { save: async () => void steps.push("save"), restore: async () => void steps.push("restore"), drop: async () => void steps.push("drop") }
  const failed = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": [ok("aaa"), ok("bbb")], "pnpm build": { code: 1, output: "boom" } })
  expect(await updateCheckout("/repo", { ...failed.deps, distBackup: backup })).toEqual({ ok: false })
  expect(steps).toEqual(["save", "restore"])
  expect(failed.printed.at(-1)).toBe("pnpm build failed:\nboom")
  steps.length = 0
  const good = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": [ok("aaa"), ok("bbb")] })
  expect(await updateCheckout("/repo", { ...good.deps, distBackup: backup })).toEqual({ ok: true, changed: true })
  expect(steps).toEqual(["save", "drop"])
  const same = fakeDeps({ "git rev-parse --abbrev-ref HEAD": ok("main"), "git rev-parse HEAD": ok("aaa") })
  expect(await updateCheckout("/repo", same.deps)).toEqual({ ok: true, changed: false })
})

test("an npm install is not updated in place: it says how and runs nothing", async () => {
  const { deps, calls, printed } = fakeDeps({})
  expect(await runUpdate("/repo", { ...deps, source: "npm" })).toBe(1)
  expect(calls).toEqual([])
  expect(printed.at(-1)).toBe("Got6 was installed with npm. Update it with `npm i -g @got6/cli@latest`.")
})

test("a .git folder is a checkout, a package under node_modules an npm install, anything else neither", () => {
  expect(installSource("/repo", (file) => file === path.join("/repo", ".git"))).toBe("checkout")
  expect(installSource("C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@got6\\cli", () => false)).toBe("npm")
  expect(installSource("/usr/local/lib/node_modules/@got6/cli", () => false)).toBe("npm")
  // Say a desktop app that bundles Got6: it updates its own way.
  expect(installSource("C:\\Program Files\\Got6\\resources\\app", () => false)).toBe("other")
  expect(installSource("/Applications/Got6.app/Contents/Resources/app", () => false)).toBe("other")
  expect(installSource("/home/a/my_node_modules_backup/got6", () => false)).toBe("other")
})

test("the desktop app's server is other, even where it would look like a checkout or npm", () => {
  expect(installSource("/repo", () => true, true)).toBe("other")
  expect(installSource("/usr/local/lib/node_modules/@got6/cli", () => false, true)).toBe("other")
})

test("GOT6_BUNDLED=1 marks the desktop app's server and is taken out of env", () => {
  const env: NodeJS.ProcessEnv = { GOT6_BUNDLED: "1", PATH: "/bin" }
  expect(takeBundled(env)).toBe(true)
  expect(env).toEqual({ PATH: "/bin" })
  expect(takeBundled(env)).toBe(false)
  for (const value of ["0", "", " ", "true"]) {
    const other: NodeJS.ProcessEnv = { GOT6_BUNDLED: value }
    expect(takeBundled(other)).toBe(false)
    expect(other).toEqual({})
  }
})

test("an install that is neither a checkout nor npm is not updated here and runs nothing", async () => {
  const { deps, calls, printed } = fakeDeps({})
  expect(await runUpdate("/repo", { ...deps, source: "other" })).toBe(1)
  expect(calls).toEqual([])
  expect(printed.at(-1)).toBe("Not updating: this Got6 is not a git checkout or an npm install. Update it the way you installed it.")
})
