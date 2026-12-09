import { compareVersions, newestReleaseTag, parseVersion, type UpdateChannel } from "../shared/update.js"
import type { UpdateRunner } from "./update.js"

// Is there a newer Got6? Only git: fetch the tags, then compare. No AI, no GitHub API; works with a private repo
// and the user's own git login.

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

export async function checkForUpdate(channel: UpdateChannel, deps: CheckDeps): Promise<CheckOutcome> {
  try {
    const fetched = await git(deps, ["fetch", "--tags", "origin"])
    if (fetched.code !== 0) return { ok: false, error: `git fetch failed: ${fetched.output.trim().split(/\r?\n/).at(-1) ?? ""}` }
    return channel === "stable" ? await checkStable(deps) : await checkLatest(deps)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
