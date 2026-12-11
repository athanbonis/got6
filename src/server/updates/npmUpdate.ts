import path from "node:path"
import { compareNpmVersions, NPM_PACKAGE, NPM_UPDATE_COMMAND, npmTarget, parseDistTags, parseNpmVersion, type UpdateChannel } from "../../shared/update.js"
import { doneMessage, stepFailed, type CheckoutUpdate, type UpdateRunner } from "./update.js"

// Updates a Got6 installed with `npm i -g`: checks it sits in npm's global folder, then installs the newest version
// over it: the newest release, or on the Preview channel the newest preview build when that is newer. Anything unexpected (another global folder, as with nvm, Volta or pnpm; no write access; no network)
// changes nothing and says to run the npm command by hand.

export interface NpmUpdateDeps {
  run: UpdateRunner
  print: (line: string) => void
  // Port of a running Got6, or null. The app passes null: it is the one running and restarts after.
  runningPort: () => Promise<number | null>
  // The real path of a folder, or null when it is not there.
  realpath: (folder: string) => string | null
  // The version in the package folder's package.json, read fresh each time.
  readVersion: () => string | null
  // A folder outside the package to run npm in: npm replaces the package folder, so it must not be the cwd.
  workDir: string
  platform: NodeJS.Platform
  // True when this Got6 restarts itself after the update.
  restarts?: boolean
  // stable when not given.
  channel?: UpdateChannel
}

// An exact version, never a tag: a tag can point at an older build than the one running.
export function npmInstallArgs(version: string): string[] {
  return ["install", "--global", `${NPM_PACKAGE}@${version}`]
}

const BY_HAND = `Update it by hand: close Got6 and run \`${NPM_UPDATE_COMMAND}\`.`

// Where `npm i -g` puts the package for a global prefix: <prefix>/node_modules on Windows, <prefix>/lib/node_modules elsewhere.
export function globalPackageDir(prefix: string, platform: NodeJS.Platform): string {
  const join = platform === "win32" ? path.win32.join : path.posix.join
  return platform === "win32" ? join(prefix, "node_modules", NPM_PACKAGE) : join(prefix, "lib", "node_modules", NPM_PACKAGE)
}

function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  const norm = (value: string): string => {
    const trimmed = value.replace(/[\\/]+$/, "")
    return platform === "win32" ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed
  }
  return norm(a) === norm(b)
}

const lastLine = (output: string): string => output.trim().split(/\r?\n/).at(-1)?.trim() ?? ""

export async function updateNpm(root: string, deps: NpmUpdateDeps): Promise<CheckoutUpdate> {
  // In the app the failure notice already says how to update by hand; the terminal gets it here. The reason comes last.
  const hand = deps.restarts === true ? "" : ` ${BY_HAND}`
  deps.print(`Updating Got6 (npm) in ${root}`)
  const port = await deps.runningPort()
  if (port !== null) {
    deps.print(`Not updating: Got6 is running (port ${port}). Stop it first, or use Update in the app.`)
    return { ok: false }
  }
  const prefixRun = await deps.run("npm", ["prefix", "--global"], deps.workDir)
  const prefix = prefixRun.code === 0 ? lastLine(prefixRun.output) : ""
  if (prefix === "") {
    deps.print(`Not updating: npm did not say where its global packages are.${hand}`)
    return { ok: false }
  }
  const expected = deps.realpath(globalPackageDir(prefix, deps.platform))
  const actual = deps.realpath(root)
  if (expected === null || actual === null || !samePath(expected, actual, deps.platform)) {
    deps.print(`Not updating: this Got6 is not in npm's global folder (${prefix}), so it was installed another way, for example with nvm, Volta or pnpm. Update it the way you installed it.`)
    return { ok: false }
  }
  const before = deps.readVersion()
  const viewed = await deps.run("npm", ["view", NPM_PACKAGE, "dist-tags", "--json"], deps.workDir)
  const tags = viewed.code === 0 ? parseDistTags(viewed.output) : null
  const target = tags === null ? null : npmTarget(tags, deps.channel ?? "stable")
  const targetVersion = target === null ? null : parseNpmVersion(target)
  if (target === null || targetVersion === null) {
    deps.print(`Not updating: npm did not say which version is newest.${hand}`)
    return { ok: false }
  }
  const beforeVersion = before === null ? null : parseNpmVersion(before)
  if (beforeVersion !== null && compareNpmVersions(targetVersion, beforeVersion) <= 0) {
    deps.print("Already up to date.")
    return { ok: true, changed: false }
  }
  const args = npmInstallArgs(target)
  deps.print(`npm ${args.join(" ")}`)
  const installed = await deps.run("npm", args, deps.workDir)
  if (installed.code !== 0) {
    deps.print(stepFailed("npm install", installed.output))
    // npm's first error line says why (EACCES, E404, ENOTFOUND…); its last is only where the log is.
    const said = installed.output.split(/\r?\n/).map((line) => line.trim())
    const reason = said.find((line) => line.startsWith("npm error")) ?? lastLine(installed.output)
    deps.print(`npm install failed${reason === "" ? "" : `: ${reason}`}.${hand}`)
    return { ok: false }
  }
  const after = deps.readVersion()
  if (after === null) {
    deps.print(`npm finished, but the new package.json could not be read.${hand}`)
    return { ok: false }
  }
  if (after === before) {
    deps.print("Already up to date.")
    return { ok: true, changed: false }
  }
  deps.print(doneMessage(`v${after.replace(/^v/, "")}`, deps.restarts === true))
  return { ok: true, changed: true }
}
