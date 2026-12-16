import { changelogSectionText } from "../src/shared/changelog.js"
import { isRecord } from "../src/shared/guards.js"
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

// The Test workflow's jobs a release needs, by the names its matrix gives them.
const TEST_JOBS = [
  { name: "test (ubuntu-latest)", system: "Linux" },
  { name: "test (windows-latest)", system: "Windows" },
  { name: "test (macos-latest)", system: "macOS" },
]

const START_TESTS: Command = { cmd: "gh", args: ["workflow", "run", "test.yml", "--ref", "main", "-f", "all_systems=true"] }

export interface TestJob {
  name: string
  status: string
  conclusion: string
}

export interface TestRun {
  id: number
  headSha: string
  event: string
  status: string
  conclusion: string
  jobs: TestJob[]
}

// What one run lacks; empty means it passed on all three systems.
function runGaps(run: TestRun): string[] {
  if (run.status !== "completed") return ["still running"]
  const gaps = TEST_JOBS.flatMap(({ name, system }) => {
    const job = run.jobs.find((candidate) => candidate.name === name)
    if (job === undefined) return [`${system} missing`]
    if (job.status !== "completed") return [`${system} not finished`]
    return job.conclusion === "success" ? [] : [`${system} ${job.conclusion || "without a result"}`]
  })
  return gaps.length === 0 && run.conclusion !== "success" ? [`the run ended as ${run.conclusion || "unknown"}`] : gaps
}

// Why the commit may not be released, or null when a run started by hand passed on all three systems on exactly it.
// runs is newest first; null means GitHub could not be asked.
export function testProblem(sha: string | null, runs: TestRun[] | null): string | null {
  const start = describe(START_TESTS)
  if (sha === null) return "The commit to release could not be read, so its tests could not be checked."
  if (runs === null) return `GitHub could not be asked whether the tests passed on ${sha}. Check \`gh auth status\` and try again. If that commit has no run yet, start one:\n  ${start}`
  const own = runs.filter((run) => run.headSha === sha && run.event === "workflow_dispatch")
  if (own.some((run) => runGaps(run).length === 0)) return null
  const needs = `The tests have not passed on Linux, Windows and macOS on ${sha}.`
  const going = own.find((run) => run.status !== "completed")
  // Starting another run on main would cancel this one.
  if (going !== undefined) return `${needs} Run ${going.id} is still running; wait for it:\n  gh run watch ${going.id}\n  If it does not pass on all three, start a new one:\n  ${start}`
  const newest = own[0]
  const missing = newest === undefined ? "No run on all three systems was started by hand for this commit (a push only tests Linux)." : `Run ${newest.id}: ${runGaps(newest).join(", ")}.`
  return `${needs} ${missing} Start one, and release once it is green:\n  ${start}`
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
  // The commit being released, and the Test workflow's runs on it; null when unknown.
  sha: string | null
  testRuns: TestRun[] | null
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
  const tests = testProblem(facts.sha, facts.testRuns)
  if (tests !== null) problems.push(tests)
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

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const textOf = (value: unknown): string => (typeof value === "string" ? value : "")

// The runs started by hand on one commit, newest first, with their jobs. Any failed or odd answer gives null.
async function gatherTestRuns(run: Run, sha: string): Promise<TestRun[] | null> {
  const list = await out(run, "gh", ["run", "list", "--workflow", "test.yml", "--commit", sha, "--event", "workflow_dispatch", "--limit", "100", "--json", "databaseId,headSha,event,status,conclusion"])
  const rows = list.code === 0 ? parseJson(list.stdout) : null
  if (!Array.isArray(rows)) return null
  const runs: TestRun[] = []
  for (const row of rows) {
    if (!isRecord(row) || typeof row.databaseId !== "number") return null
    const view = await out(run, "gh", ["run", "view", String(row.databaseId), "--json", "jobs"])
    const detail = view.code === 0 ? parseJson(view.stdout) : null
    if (!isRecord(detail) || !Array.isArray(detail.jobs)) return null
    const jobs = detail.jobs.filter(isRecord).map((job) => ({ name: textOf(job.name), status: textOf(job.status), conclusion: textOf(job.conclusion) }))
    runs.push({ id: row.databaseId, headSha: textOf(row.headSha), event: textOf(row.event), status: textOf(row.status), conclusion: textOf(row.conclusion), jobs })
  }
  return runs
}

// Read-only questions about the checkout, origin and the Test workflow.
export async function gatherFacts(run: Run, version: string, changelog: string | null, packageJson: string | null): Promise<ReleaseFacts> {
  const local = await out(run, "git", ["tag", "--list", version])
  const remote = await out(run, "git", ["ls-remote", "--tags", "origin", `refs/tags/${version}`])
  const status = await out(run, "git", ["status", "--porcelain"])
  const branch = await out(run, "git", ["rev-parse", "--abbrev-ref", "HEAD"])
  await out(run, "git", ["fetch", "origin", "main"])
  const counts = await out(run, "git", ["rev-list", "--left-right", "--count", "origin/main...HEAD"])
  const head = await out(run, "git", ["rev-parse", "HEAD"])
  const sha = head.code === 0 && /^[0-9a-f]{40,64}$/.test(head.stdout.trim()) ? head.stdout.trim() : null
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
    sha,
    testRuns: sha === null ? null : await gatherTestRuns(run, sha),
  }
}

export function describe(command: Command): string {
  return [command.cmd, ...command.args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(" ")
}
