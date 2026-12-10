import { expect, test } from "vitest"
import { globalPackageDir, NPM_INSTALL_ARGS, updateNpm, type NpmUpdateDeps } from "../../src/server/npmUpdate.js"
import type { UpdateResult } from "../../src/server/update.js"

const WIN_PREFIX = "C:\\Users\\me\\AppData\\Roaming\\npm"
const WIN_ROOT = "C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@got6\\cli"

interface Fake {
  deps: NpmUpdateDeps
  printed: string[]
  calls: string[]
}

// versions: what package.json says before and after the install.
function fake(opts: { prefix?: UpdateResult; install?: UpdateResult; versions?: [string | null, string | null]; port?: number | null; restarts?: boolean; platform?: NodeJS.Platform; real?: (folder: string) => string | null } = {}): Fake {
  const printed: string[] = []
  const calls: string[] = []
  let installed = false
  const [before, after] = opts.versions ?? ["0.5.2", "0.5.3"]
  const deps: NpmUpdateDeps = {
    run: async (program, args, cwd) => {
      calls.push(`${program} ${args.join(" ")} @ ${cwd}`)
      if (args[0] === "prefix") return opts.prefix ?? { code: 0, output: `${WIN_PREFIX}\n` }
      installed = true
      return opts.install ?? { code: 0, output: "changed 1 package" }
    },
    print: (line) => printed.push(line),
    runningPort: async () => opts.port ?? null,
    realpath: opts.real ?? ((folder) => folder),
    readVersion: () => (installed ? after : before),
    workDir: "C:\\Users\\me",
    platform: opts.platform ?? "win32",
    ...(opts.restarts === undefined ? {} : { restarts: opts.restarts }),
  }
  return { deps, printed, calls }
}

test("the global package folder is under node_modules on Windows and lib/node_modules elsewhere", () => {
  expect(globalPackageDir(WIN_PREFIX, "win32")).toBe(WIN_ROOT)
  expect(globalPackageDir("/usr/local", "linux")).toBe("/usr/local/lib/node_modules/@got6/cli")
  expect(globalPackageDir("/opt/homebrew", "darwin")).toBe("/opt/homebrew/lib/node_modules/@got6/cli")
})

test("an npm install in the global folder installs the newest version from the home folder and says so", async () => {
  const { deps, printed, calls } = fake({ restarts: true })
  expect(await updateNpm(WIN_ROOT, deps)).toEqual({ ok: true, changed: true })
  expect(calls).toEqual(["npm prefix --global @ C:\\Users\\me", `npm ${NPM_INSTALL_ARGS.join(" ")} @ C:\\Users\\me`])
  expect(NPM_INSTALL_ARGS).toEqual(["install", "--global", "@got6/cli@latest"])
  expect(printed.at(-1)).toBe("Updated to v0.5.3.")
})

test("from the terminal it says to start got6 again", async () => {
  const { deps, printed } = fake()
  await updateNpm(WIN_ROOT, deps)
  expect(printed.at(-1)).toBe("Updated to v0.5.3. Start got6 again.")
})

test("the path check ignores case and slashes on Windows", async () => {
  const { deps } = fake({ real: (folder) => folder.replace(/\\/g, "/").toUpperCase() })
  expect((await updateNpm(WIN_ROOT.toLowerCase(), deps)).ok).toBe(true)
})

test("the same version after npm means nothing changed and no restart", async () => {
  const { deps, printed } = fake({ versions: ["0.5.3", "0.5.3"] })
  expect(await updateNpm(WIN_ROOT, deps)).toEqual({ ok: true, changed: false })
  expect(printed.at(-1)).toBe("Already up to date.")
})

test("a Got6 outside npm's global folder (nvm, Volta, pnpm) is left alone", async () => {
  const { deps, printed, calls } = fake()
  expect(await updateNpm("C:\\Users\\me\\.volta\\tools\\image\\packages\\@got6\\cli\\node_modules\\@got6\\cli", deps)).toEqual({ ok: false })
  expect(calls).toHaveLength(1)
  expect(printed.at(-1)).toContain("not in npm's global folder")
})

test("a missing folder or an npm that won't say its prefix changes nothing", async () => {
  const gone = fake({ real: () => null })
  expect(await updateNpm(WIN_ROOT, gone.deps)).toEqual({ ok: false })
  const silent = fake({ prefix: { code: 1, output: "npm error something" } })
  expect(await updateNpm(WIN_ROOT, silent.deps)).toEqual({ ok: false })
  expect(silent.calls).toHaveLength(1)
  expect(silent.printed.at(-1)).toContain("npm did not say where its global packages are")
  expect(silent.printed.at(-1)).toContain("npm i -g @got6/cli@latest")
})

test("a failed install ends on npm's own reason, with the by-hand command only in the terminal", async () => {
  const install = { code: 243, output: "npm error code EACCES\nnpm error syscall rename\nnpm error A complete log of this run can be found in: x.log" }
  const terminal = fake({ install })
  expect(await updateNpm(WIN_ROOT, terminal.deps)).toEqual({ ok: false })
  expect(terminal.printed.at(-1)).toBe("npm install failed: npm error code EACCES. Update it by hand: close Got6 and run `npm i -g @got6/cli@latest`.")
  const app = fake({ install, restarts: true })
  await updateNpm(WIN_ROOT, app.deps)
  expect(app.printed.at(-1)).toBe("npm install failed: npm error code EACCES.")
})

test("from the terminal it refuses while Got6 is running", async () => {
  const { deps, printed, calls } = fake({ port: 4517 })
  expect(await updateNpm(WIN_ROOT, deps)).toEqual({ ok: false })
  expect(calls).toEqual([])
  expect(printed.at(-1)).toContain("Got6 is running (port 4517)")
})
