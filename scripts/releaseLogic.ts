import { changelogSectionText } from "../src/shared/changelog.js"
import { compareVersions, NPM_PREVIEW_TAG, parseNpmVersion, parseVersion } from "../src/shared/update.js"

export interface Command {
  cmd: string
  args: string[]
}

export interface RunResult {
  code: number
  stdout: string
}

// Runs one command with an argument array (never a shell string).
export type Run = (command: Command) => Promise<RunResult>

export function isReleaseVersion(text: string): boolean {
  return /^v\d+\.\d+\.\d+$/.test(text)
}

// A preview build of the next release, like v0.6.0-preview.1: a GitHub prerelease, on npm under the preview tag.
export function isPreviewVersion(text: string): boolean {
  return /^v\d+\.\d+\.\d+-preview\.[1-9]\d*$/.test(text)
}

// Where a version's release notes come from: its own section, or Unreleased for a preview build.
export function changelogSectionFor(version: string): string {
  return isPreviewVersion(version) ? "Unreleased" : version
}

// A preview build must be of a version after package.json's, which still names the last release.
function previewAhead(version: string, packageJsonVersion: string | null): boolean {
  const preview = parseNpmVersion(version)
  const released = packageJsonVersion === null ? null : parseVersion(packageJsonVersion)
  return preview !== null && released !== null && compareVersions(preview.base, released) > 0
}

export interface ReleaseFacts {
  version: string
  tagExistsLocal: boolean
  tagExistsRemote: boolean
  dirty: boolean
  branch: string
  // Commits on origin/main that this checkout lacks, and the other way round.
  behind: number
  ahead: number
  changelog: string | null
  // package.json "version"; must already match (the bump ships in the owner-approved release push).
  packageVersion: string | null
}

// What stops the release; empty means go.
export function releaseProblems(facts: ReleaseFacts): string[] {
  const problems: string[] = []
  const preview = isPreviewVersion(facts.version)
  if (!isReleaseVersion(facts.version) && !preview) problems.push(`"${facts.version}" is not a version like v1.2.3 or v1.2.3-preview.1.`)
  if (facts.tagExistsLocal) problems.push(`Tag ${facts.version} already exists here.`)
  if (facts.tagExistsRemote) problems.push(`Tag ${facts.version} already exists on origin.`)
  if (facts.dirty) problems.push("The working tree has uncommitted changes.")
  if (facts.branch !== "main") problems.push(`On "${facts.branch}", not main.`)
  if (facts.behind > 0) problems.push(`main is ${facts.behind} commit(s) behind origin/main.`)
  if (facts.ahead > 0) problems.push(`main is ${facts.ahead} commit(s) ahead of origin/main; push or drop them first.`)
  if (isReleaseVersion(facts.version) && facts.packageVersion !== facts.version.slice(1)) problems.push(`package.json version is "${facts.packageVersion ?? "missing"}", not "${facts.version.slice(1)}"; push the version bump first.`)
  if (preview && !previewAhead(facts.version, facts.packageVersion)) problems.push(`${facts.version} is not after package.json's version "${facts.packageVersion ?? "missing"}"; a preview build is of the next release.`)
  const section = changelogSectionFor(facts.version)
  if (facts.changelog === null || changelogSectionText(facts.changelog, section) === null) problems.push(`CHANGELOG.md has no "## ${section}" section with content.`)
  return problems
}

// Release title and annotated tag message, e.g. "Got6 v0.4.3".
export function releaseTitle(version: string): string {
  return `Got6 ${version}`
}

// The release notes: how to install this version from npm, then the version's CHANGELOG section.
export function releaseNotes(version: string, section: string): string {
  const bare = version.replace(/^v/, "")
  const line = `**Install or update:** \`npm i -g @got6/cli@${bare}\` ([npm](https://www.npmjs.com/package/@got6/cli/v/${bare}))`
  const install = isPreviewVersion(version) ? `${line}\n\nA preview build of the next release. To get these in the app, choose Preview under Settings > Update channel.` : line
  return section.trim() === "" ? install : `${install}\n\n${section.trim()}`
}

// The commands that change things, in order. Only the tag is pushed, never a branch.
export function releaseSteps(version: string, notesFile: string): Command[] {
  return [
    { cmd: "git", args: ["tag", "-a", version, "-m", releaseTitle(version)] },
    { cmd: "git", args: ["push", "origin", `refs/tags/${version}`] },
    { cmd: "gh", args: ["release", "create", version, "--title", releaseTitle(version), "--notes-file", notesFile, ...(isPreviewVersion(version) ? ["--prerelease"] : [])] },
  ]
}

// What the publish workflow puts on npm for a release tag: the version and its dist-tag. A release must match
// package.json; a preview build (a GitHub prerelease) gets its version from the tag. Anything else is an error.
export type PublishPlan = { ok: true; version: string; npmTag: string } | { ok: false; error: string }

export function publishPlan(tag: string, prerelease: boolean, packageJsonVersion: string | null): PublishPlan {
  if (isPreviewVersion(tag)) {
    if (!prerelease) return { ok: false, error: `${tag} is a preview build but the GitHub release is not a prerelease.` }
    if (!previewAhead(tag, packageJsonVersion)) return { ok: false, error: `${tag} is not after package.json's version "${packageJsonVersion ?? "missing"}".` }
    return { ok: true, version: tag.slice(1), npmTag: NPM_PREVIEW_TAG }
  }
  if (!isReleaseVersion(tag)) return { ok: false, error: `${tag} is not a version like v1.2.3 or v1.2.3-preview.1.` }
  if (prerelease) return { ok: false, error: `${tag} is a release but the GitHub release is a prerelease.` }
  if (packageJsonVersion !== tag.slice(1)) return { ok: false, error: `Tag ${tag} does not match package.json ${packageJsonVersion ?? "missing"}.` }
  return { ok: true, version: tag.slice(1), npmTag: "latest" }
}

export function packageVersion(packageJson: string): string | null {
  return /"version"\s*:\s*"([^"]*)"/.exec(packageJson)?.[1] ?? null
}

async function out(run: Run, cmd: string, args: string[]): Promise<RunResult> {
  return run({ cmd, args })
}

// Read-only questions about the checkout and origin.
export async function gatherFacts(run: Run, version: string, changelog: string | null, packageJson: string | null): Promise<ReleaseFacts> {
  const local = await out(run, "git", ["tag", "--list", version])
  const remote = await out(run, "git", ["ls-remote", "--tags", "origin", `refs/tags/${version}`])
  const status = await out(run, "git", ["status", "--porcelain"])
  const branch = await out(run, "git", ["rev-parse", "--abbrev-ref", "HEAD"])
  await out(run, "git", ["fetch", "origin", "main"])
  const counts = await out(run, "git", ["rev-list", "--left-right", "--count", "origin/main...HEAD"])
  const [behind, ahead] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : []
  return {
    version,
    tagExistsLocal: local.stdout.trim() !== "",
    tagExistsRemote: remote.code !== 0 || remote.stdout.trim() !== "",
    dirty: status.code !== 0 || status.stdout.trim() !== "",
    branch: branch.stdout.trim(),
    // Unknown counts block the release.
    behind: Number.isFinite(behind) ? (behind as number) : 1,
    ahead: Number.isFinite(ahead) ? (ahead as number) : 1,
    changelog,
    packageVersion: packageJson === null ? null : packageVersion(packageJson),
  }
}

export function describe(command: Command): string {
  return [command.cmd, ...command.args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(" ")
}
