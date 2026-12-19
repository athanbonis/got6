import { randomBytes } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import type { GhRunner } from "./gh.js"
import { redactReportText } from "./reportRedact.js"
import { redactSecrets } from "./redactText.js"

// In-app bug reports: built and redacted here, filed with the reporter's own gh login. Agent-neutral.

export const DEFAULT_BUG_REPO = "athanbonis/got6"
export const MAX_FIELD = 4000
export const LOG_LINES = 30
const MAX_LOG_LINE = 300
const LABELS = ["bug", "from-app"]
const MAX_TITLE = 80

export interface ReportInput {
  what: string
  expected: string
}

export interface ReportFacts {
  version: string
  channel: string
  os: string
  logTail: string
  // Stored secrets (provider keys, connector tokens) cut out word for word, before the shape rules.
  secrets?: readonly string[]
}

export interface Report {
  title: string
  body: string
}

// The repo as org/repo, or the default for anything else.
export function bugRepoOf(value: unknown): string {
  const spec = parseRepoSpec(value)
  return spec === null ? DEFAULT_BUG_REPO : `${spec.org}/${spec.repo}`
}

function clean(text: string, max: number, secrets: readonly string[]): string {
  const trimmed = redactSecrets(text, secrets).replace(/\r\n?/g, "\n").trim()
  return redactReportText(trimmed.length > max ? `${trimmed.slice(0, max)}\n[cut]` : trimmed)
}

// The last lines of a log, each cut short.
export function lastLines(text: string, count: number = LOG_LINES): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((line) => line.trim() !== "")
  return lines
    .slice(-count)
    .map((line) => (line.length > MAX_LOG_LINE ? `${line.slice(0, MAX_LOG_LINE)}…` : line))
    .join("\n")
}

// A fence longer than any run of backticks inside, so the log cannot close it.
function fenceFor(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length))
  return "`".repeat(longest + 1)
}

function titleOf(what: string): string {
  const line = what.split("\n").find((part) => part.trim() !== "")?.trim() ?? "Bug report"
  const short = line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line
  return `[app] ${short}`
}

// Everything in the report is redacted here, whoever wrote it.
export function buildReport(input: ReportInput, facts: ReportFacts): Report {
  const secrets = facts.secrets ?? []
  const what = clean(input.what, MAX_FIELD, secrets)
  const expected = clean(input.expected, MAX_FIELD, secrets)
  const log = redactReportText(lastLines(redactSecrets(facts.logTail, secrets)))
  const fence = fenceFor(log)
  const details = [`- Got6: ${facts.version}`, `- Update channel: ${facts.channel}`, `- OS: ${facts.os}`].map((line) => redactReportText(line)).join("\n")
  const logPart = log === "" ? "(no log found)" : `${fence}\n${log}\n${fence}`
  const body = ["### What happened", what, "### What I expected", expected === "" ? "(not said)" : expected, "### Details", details, `### Error log (last ${LOG_LINES} lines)`, logPart, "", "_Sent from Got6. Redacted before sending._"].join("\n\n")
  return { title: redactReportText(titleOf(what)), body }
}

// null when the report is fine to build.
export function checkInput(input: ReportInput): "empty" | null {
  return input.what.trim() === "" ? "empty" : null
}

export type FileResult = { ok: true; url: string; repo: string } | { ok: false; error: "no_gh" | "not_signed_in" | "limit" | "failed"; message: string }

export interface TempBody {
  path: string
  remove(): Promise<void>
}

export async function writeTempBody(body: string): Promise<TempBody> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "got6-report-"))
  const file = path.join(dir, "body.md")
  try {
    await writeFile(file, body, { encoding: "utf8", mode: 0o600 })
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  return { path: file, remove: () => rm(dir, { recursive: true, force: true }) }
}

const ISSUE_URL = /https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/\d+/

function labelProblem(stderr: string): boolean {
  return /label/i.test(stderr)
}

// gh's GraphQL error for an account a company manages (GitHub Enterprise Managed Users), which can't post outside it.
const MANAGED_USER = /Enterprise Managed User/i
export const MANAGED_USER_MESSAGE = "Your GitHub account is managed by your company and can't post here. Copy the report and send it to the owner."

function shortMessage(text: string): string {
  if (MANAGED_USER.test(text)) return MANAGED_USER_MESSAGE
  const line = redactReportText(text).split("\n").find((part) => part.trim() !== "")?.trim() ?? "gh failed."
  return line.length > 200 ? `${line.slice(0, 200)}…` : line
}

export interface FileDeps {
  run: GhRunner
  temp?: (body: string) => Promise<TempBody>
}

// gh issue create, arguments as an array, the body from a temp file. Missing labels are retried without.
export async function fileIssue(report: Report, repo: string, deps: FileDeps): Promise<FileResult> {
  const auth = await deps.run(["auth", "status"])
  if (auth.missing) return { ok: false, error: "no_gh", message: "GitHub CLI (gh) is not installed." }
  if (auth.code !== 0) return { ok: false, error: "not_signed_in", message: "gh is not signed in. Run gh auth login." }
  const temp = await (deps.temp ?? writeTempBody)(report.body)
  try {
    const base = ["issue", "create", "--repo", repo, "--title", report.title, "--body-file", temp.path]
    let made = await deps.run([...base, ...LABELS.flatMap((label) => ["--label", label])])
    if (made.code !== 0 && labelProblem(made.stderr)) made = await deps.run(base)
    const url = ISSUE_URL.exec(made.stdout)?.[0]
    if (made.code !== 0 || url === undefined) return { ok: false, error: "failed", message: shortMessage(made.stderr || made.stdout) }
    return { ok: true, url, repo }
  } finally {
    await temp.remove().catch(() => undefined)
  }
}

export interface RateLimit {
  // True and counted, or false when the window is full.
  take(): boolean
}

// A runaway guard: at most `max` filings per window.
export function createRateLimit(max: number, windowMs: number, now: () => number = Date.now): RateLimit {
  let times: number[] = []
  return {
    take() {
      const at = now()
      times = times.filter((time) => at - time < windowMs)
      if (times.length >= max) return false
      times.push(at)
      return true
    },
  }
}

export const LIMIT_MESSAGE = "Too many reports for now. Try again in an hour."

export interface BugReportsDeps {
  run: GhRunner
  version: () => string
  channel: () => string
  osText: () => string
  repo: () => string
  // The raw end of Got6's own log; "" when there is none.
  readLog: () => Promise<string>
  secrets?: () => readonly string[]
  limit?: RateLimit
  temp?: (body: string) => Promise<TempBody>
  // A draft id must not repeat across restarts: an old card may still name one.
  newId?: () => string
}

export interface Draft {
  id: string
  report: Report
  repo: string
}

export interface BugReports {
  repo(): string
  preview(input: ReportInput): Promise<Report>
  file(input: ReportInput): Promise<FileResult>
  // The lead's draft, kept (already redacted) until the owner confirms its card; nothing is filed.
  draft(input: ReportInput): Promise<Draft>
  // Files a kept draft once; null when it is gone.
  fileDraft(id: string): Promise<FileResult | null>
  draftOf(id: string): Draft | null
  // The issue a draft became, once filed.
  filedUrl(id: string): string | null
}

const MAX_DRAFTS = 5

export function createBugReports(deps: BugReportsDeps): BugReports {
  const limit = deps.limit ?? createRateLimit(3, 60 * 60 * 1000)
  const drafts = new Map<string, Draft>()
  const filed = new Map<string, string>()
  const newId = deps.newId ?? (() => `bug-${randomBytes(4).toString("hex")}`)
  const build = async (input: ReportInput): Promise<Report> => {
    const log = await deps.readLog().catch(() => "")
    return buildReport(input, { version: deps.version(), channel: deps.channel(), os: deps.osText(), logTail: log, secrets: deps.secrets?.() ?? [] })
  }
  const send = async (report: Report): Promise<FileResult> => {
    if (!limit.take()) return { ok: false, error: "limit", message: LIMIT_MESSAGE }
    return fileIssue(report, bugRepoOf(deps.repo()), { run: deps.run, ...(deps.temp === undefined ? {} : { temp: deps.temp }) })
  }
  return {
    repo: () => bugRepoOf(deps.repo()),
    preview: build,
    file: async (input) => send(await build(input)),
    async draft(input) {
      const draft = { id: newId(), report: await build(input), repo: bugRepoOf(deps.repo()) }
      drafts.set(draft.id, draft)
      for (const old of [...drafts.keys()].slice(0, Math.max(0, drafts.size - MAX_DRAFTS))) drafts.delete(old)
      return draft
    },
    async fileDraft(id) {
      const draft = drafts.get(id)
      if (draft === undefined) return null
      const result = await send(draft.report)
      // Kept on a failure so the owner can try again; gone once filed.
      if (result.ok) {
        drafts.delete(id)
        filed.set(id, result.url)
      }
      return result
    },
    draftOf: (id) => drafts.get(id) ?? null,
    filedUrl: (id) => filed.get(id) ?? null,
  }
}
