import { compareNpmVersions, compareVersions, newestReleaseTag, NPM_PACKAGE, npmTarget, parseDistTags, parseNpmVersion, parseVersion, type UpdateChannel, type UpdateSource } from "../../shared/update.js"
import type { UpdateRunner } from "./update.js"

// Is there a newer Got6? A checkout asks git: fetch the tags, then compare. No AI, no GitHub API; works with a private
// repo and the user's own git login. An npm install asks the npm registry for the package's newest version.

export interface UpdateFound {
  channel: UpdateChannel
  available: boolean
  current: string | null
  next: string | null
}

export type CheckOutcome = { ok: true; found: UpdateFound } | { ok: false; error: string }

export interface CheckDeps {
  run: UpdateRunner
  root: string
  // package.json's version, the running version when HEAD is on no release tag.
  packageVersion: string
  // checkout when not given.
  source?: UpdateSource
}

const lines = (output: string): string[] => output.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "")

async function git(deps: CheckDeps, args: string[]): Promise<{ code: number; output: string }> {
  return deps.run("git", args, deps.root)
}

// The running release: a vX.Y.Z tag on HEAD, else package.json's version.
async function runningVersion(deps: CheckDeps): Promise<string | null> {
  const onHead = await git(deps, ["tag", "--points-at", "HEAD"])
  const tag = onHead.code === 0 ? newestReleaseTag(lines(onHead.output)) : null
  if (tag !== null) return tag
  return parseVersion(deps.packageVersion) === null ? null : `v${deps.packageVersion.replace(/^v/, "")}`
}

async function checkStable(deps: CheckDeps): Promise<CheckOutcome> {
  const listed = await git(deps, ["tag", "--list", "v*"])
  if (listed.code !== 0) return { ok: false, error: "git tag failed" }
  const newest = newestReleaseTag(lines(listed.output))
  const current = await runningVersion(deps)
  if (newest === null) return { ok: true, found: { channel: "stable", available: false, current, next: null } }
  const newestVersion = parseVersion(newest)
  const currentVersion = current === null ? null : parseVersion(current)
  const newer = newestVersion !== null && (currentVersion === null || compareVersions(newestVersion, currentVersion) > 0)
  // A checkout that already has the release (main ahead of it) has nothing to gain.
  const contained = newer ? (await git(deps, ["merge-base", "--is-ancestor", `refs/tags/${newest}`, "HEAD"])).code === 0 : false
  return { ok: true, found: { channel: "stable", available: newer && !contained, current, next: newest } }
}

async function checkLatest(deps: CheckDeps): Promise<CheckOutcome> {
  const head = await git(deps, ["rev-parse", "--short", "HEAD"])
  const remote = await git(deps, ["rev-parse", "--short", "refs/remotes/origin/main"])
  if (head.code !== 0 || remote.code !== 0) return { ok: false, error: "git rev-parse failed" }
  const behind = await git(deps, ["rev-list", "--count", "HEAD..refs/remotes/origin/main"])
  if (behind.code !== 0) return { ok: false, error: "git rev-list failed" }
  const count = Number(behind.output.trim())
  return { ok: true, found: { channel: "latest", available: Number.isInteger(count) && count > 0, current: head.output.trim(), next: remote.output.trim() } }
}

// npm keeps releases under its latest tag and preview builds under preview; npmTarget picks per channel.
async function checkNpm(channel: UpdateChannel, deps: CheckDeps): Promise<CheckOutcome> {
  const viewed = await deps.run("npm", ["view", NPM_PACKAGE, "dist-tags", "--json"], deps.root)
  if (viewed.code !== 0) {
    const said = lines(viewed.output)
    const reason = said.find((line) => line.startsWith("npm error")) ?? said.at(-1)
    return { ok: false, error: reason === undefined ? "npm view failed" : `npm view failed: ${reason}` }
  }
  const tags = parseDistTags(viewed.output)
  const newest = tags === null ? null : npmTarget(tags, channel)
  const newestVersion = newest === null ? null : parseNpmVersion(newest)
  if (newest === null || newestVersion === null) return { ok: false, error: "npm view gave no version" }
  const currentVersion = parseNpmVersion(deps.packageVersion)
  const current = currentVersion === null ? null : `v${deps.packageVersion.trim().replace(/^v/, "")}`
  const available = currentVersion === null || compareNpmVersions(newestVersion, currentVersion) > 0
  return { ok: true, found: { channel, available, current, next: `v${newest}` } }
}

export async function checkForUpdate(channel: UpdateChannel, deps: CheckDeps): Promise<CheckOutcome> {
  try {
    if (deps.source === "npm") return await checkNpm(channel, deps)
    if (deps.source === "other") return { ok: true, found: { channel, available: false, current: parseNpmVersion(deps.packageVersion) === null ? null : `v${deps.packageVersion.replace(/^v/, "")}`, next: null } }
    const fetched = await git(deps, ["fetch", "--tags", "origin"])
    if (fetched.code !== 0) return { ok: false, error: `git fetch failed: ${fetched.output.trim().split(/\r?\n/).at(-1) ?? ""}` }
    return channel === "stable" ? await checkStable(deps) : await checkLatest(deps)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
