import path from "node:path"
import { readEnv } from "../core/env.js"
import { isReleaseTag, newestReleaseTag, NPM_UPDATE_COMMAND, type UpdateChannel, type UpdateSource } from "../../shared/update.js"

// `got6 update`: moves the checkout the running binary lives in to the newest release (stable) or main's tip
// (latest), then installs and builds. The same steps run in the app for an update when idle.

export type UpdateProgram = "git" | "pnpm" | "npm"
export type UpdateResult = { code: number; output: string }
// Runs one program with an argument array in a folder; never through a shell.
export type UpdateRunner = (program: UpdateProgram, args: string[], cwd: string) => Promise<UpdateResult>

export interface UpdateDeps {
  run: UpdateRunner
  // Port of a running Got6, or null.
  runningPort: () => Promise<number | null>
  // The commit dist/ was built from, or null when there is no build or it is from before this was recorded.
  builtCommit: () => string | null
  // Records the commit a successful build was made from.
  markBuilt: (commit: string) => void
  print: (line: string) => void
  // True when this Got6 restarts itself after the update (a terminal run under the supervisor).
  restarts?: boolean
  // Read-only: lines about old Got6 entries in the Claude Code settings, printed after a successful update.
  settingsNote?: () => Promise<string[]>
  // stable: the newest vX.Y.Z tag; latest: main. latest when not given.
  channel?: UpdateChannel
  // Keeps the current build while the new one is made, so a failed build leaves the old one in place.
  distBackup?: DistBackup
  // checkout when not given.
  source?: UpdateSource
}

export interface DistBackup {
  save(): Promise<void>
  restore(): Promise<void>
  drop(): Promise<void>
}

export interface CheckoutFacts {
  isRepo: boolean
  atTop: boolean
  branch: string
  changes: string
  runningPort: number | null
}

const TAIL_LINES = 20

export const NPM_INSTALL_MESSAGE = `Got6 was installed with npm. Update it with \`${NPM_UPDATE_COMMAND}\`.`
export const OTHER_INSTALL_MESSAGE = "Not updating: this Got6 is not a git checkout or an npm install. Update it the way you installed it."

// Set to 1 by the desktop app (desktop/) for the server it bundles and starts.
export const BUNDLED_ENV = "GOT6_BUNDLED"

// Whether the desktop app started this server. Takes the variable out of env, so agents and the commands they run
// (say, a got6 from a checkout) don't inherit it.
export function takeBundled(env: NodeJS.ProcessEnv): boolean {
  const bundled = readEnv(env, BUNDLED_ENV) === "1"
  delete env[BUNDLED_ENV]
  return bundled
}

// The desktop app's server is "other", wherever it is. Otherwise a .git folder next to dist/ is a checkout and a
// package inside node_modules came from npm (any global install puts it there). Anything else updates its own way.
export function installSource(root: string, exists: (file: string) => boolean, bundled = false): UpdateSource {
  if (bundled) return "other"
  if (exists(path.join(root, ".git"))) return "checkout"
  return root.split(/[\\/]/).includes("node_modules") ? "npm" : "other"
}

export const NO_RELEASE_MESSAGE = "No release yet: there is no vX.Y.Z tag. Choose the Preview channel in Settings to follow main."

// Why the update must not run, or null when it may. Detached is where the stable channel leaves the checkout.
export function refuseReason(facts: CheckoutFacts): string | null {
  if (!facts.isRepo || !facts.atTop) return "Not updating: this folder is not a git checkout of Got6."
  if (facts.branch !== "main" && facts.branch !== "HEAD") return `Not updating: the checkout is on branch ${facts.branch}, not main.`
  if (facts.changes.trim() !== "") return "Not updating: the checkout has local changes. Commit or discard them first."
  if (facts.runningPort !== null) return `Not updating: Got6 is running (port ${facts.runningPort}). Stop it first.`
  return null
}

// Nothing to install or build when the build is from the current commit. A pull by hand moves HEAD without a
// build, so comparing HEAD before and after the pull is not enough.
export function upToDate(head: string, builtFrom: string | null): boolean {
  return builtFrom !== null && builtFrom.trim() === head.trim()
}

export function outputTail(output: string, lines: number = TAIL_LINES): string {
  return output.trimEnd().split(/\r?\n/).slice(-lines).join("\n")
}

export function stepFailed(label: string, output: string): string {
  const tail = outputTail(output)
  return tail === "" ? `${label} failed.` : `${label} failed:\n${tail}`
}

export function doneMessage(shaAndSubject: string, restarts: boolean = false): string {
  return `Updated to ${shaAndSubject.trim()}.${restarts ? "" : " Start got6 again."}`
}

const STEPS: ReadonlyArray<{ label: string; program: UpdateProgram; args: string[] }> = [
  { label: "pnpm install", program: "pnpm", args: ["install", "--frozen-lockfile"] },
  { label: "pnpm build", program: "pnpm", args: ["build"] },
]

// After a build: points the global got6 command at this checkout.
// A failure only warns: the build itself is fine.
const LINK_LABEL = "npm link --force"

async function linkCommands(root: string, deps: UpdateDeps): Promise<void> {
  deps.print(LINK_LABEL)
  const result = await deps.run("npm", ["link", "--force"], root)
  if (result.code === 0) return
  deps.print(stepFailed(LINK_LABEL, result.output))
  deps.print(`Updated, but the got6 command was not linked. Run \`${LINK_LABEL}\` in ${root}.`)
}

async function checkoutFacts(root: string, deps: UpdateDeps): Promise<CheckoutFacts> {
  const top = await deps.run("git", ["rev-parse", "--show-cdup"], root)
  const branch = await deps.run("git", ["rev-parse", "--abbrev-ref", "HEAD"], root)
  const status = await deps.run("git", ["status", "--porcelain", "--untracked-files=no"], root)
  return {
    isRepo: top.code === 0,
    atTop: top.output.trim() === "",
    branch: branch.output.trim(),
    changes: status.code === 0 ? status.output : "unknown",
    runningPort: await deps.runningPort(),
  }
}

async function step(root: string, deps: UpdateDeps, label: string, args: string[]): Promise<boolean> {
  const result = await deps.run("git", args, root)
  if (result.code === 0) return true
  deps.print(stepFailed(label, result.output))
  return false
}

// Fetches tags and checks out the newest release, detached. The tag name is checked before it reaches git.
async function moveToRelease(root: string, deps: UpdateDeps): Promise<boolean> {
  deps.print("git fetch --tags origin")
  if (!(await step(root, deps, "git fetch", ["fetch", "--tags", "origin"]))) return false
  const listed = await deps.run("git", ["tag", "--list", "v*"], root)
  const tag = listed.code === 0 ? newestReleaseTag(listed.output.split(/\r?\n/)) : null
  if (tag === null || !isReleaseTag(tag)) {
    deps.print(NO_RELEASE_MESSAGE)
    return false
  }
  deps.print(`git checkout ${tag}`)
  return step(root, deps, "git checkout", ["checkout", "--detach", `refs/tags/${tag}`])
}

// Back on main when the stable channel left the checkout detached, then a fast-forward pull.
async function moveToMain(root: string, deps: UpdateDeps, branch: string): Promise<boolean> {
  if (branch === "HEAD") {
    deps.print("git checkout main")
    if (!(await step(root, deps, "git checkout", ["checkout", "main"]))) return false
  }
  deps.print("git pull --ff-only")
  return step(root, deps, "git pull", ["pull", "--ff-only"])
}

async function installAndBuild(root: string, deps: UpdateDeps): Promise<boolean> {
  const backup = deps.distBackup
  try {
    await backup?.save()
  } catch (error) {
    deps.print(`Could not keep a copy of the current build: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
  for (const next of STEPS) {
    deps.print(next.label)
    const result = await deps.run(next.program, next.args, root)
    if (result.code !== 0) {
      await backup?.restore().catch(() => undefined)
      deps.print(stepFailed(next.label, result.output))
      return false
    }
  }
  await backup?.drop().catch(() => undefined)
  await linkCommands(root, deps)
  return true
}

export type CheckoutUpdate = { ok: false } | { ok: true; changed: boolean }

// The update itself. changed is false when the build already matched.
export async function updateCheckout(root: string, deps: UpdateDeps): Promise<CheckoutUpdate> {
  if (deps.source === "npm" || deps.source === "other") {
    deps.print(deps.source === "npm" ? NPM_INSTALL_MESSAGE : OTHER_INSTALL_MESSAGE)
    return { ok: false }
  }
  deps.print(`Updating Got6 in ${root}`)
  const facts = await checkoutFacts(root, deps)
  const reason = refuseReason(facts)
  if (reason !== null) {
    deps.print(reason)
    return { ok: false }
  }
  await deps.run("git", ["rev-parse", "HEAD"], root)
  const moved = (deps.channel ?? "latest") === "stable" ? await moveToRelease(root, deps) : await moveToMain(root, deps, facts.branch)
  if (!moved) return { ok: false }
  const after = await deps.run("git", ["rev-parse", "HEAD"], root)
  if (upToDate(after.output, deps.builtCommit())) {
    deps.print("Already up to date.")
    await printSettingsNote(deps)
    return { ok: true, changed: false }
  }
  if (!(await installAndBuild(root, deps))) return { ok: false }
  deps.markBuilt(after.output.trim())
  const head = await deps.run("git", ["log", "-1", "--format=%h %s"], root)
  deps.print(doneMessage(head.output, deps.restarts === true))
  await printSettingsNote(deps)
  return { ok: true, changed: true }
}

export async function runUpdate(root: string, deps: UpdateDeps): Promise<number> {
  return (await updateCheckout(root, deps)).ok ? 0 : 1
}

async function printSettingsNote(deps: UpdateDeps): Promise<void> {
  for (const line of (await deps.settingsNote?.().catch(() => [])) ?? []) deps.print(line)
}
