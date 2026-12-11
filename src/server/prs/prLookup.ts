import { isBranchSafeName } from "../../shared/agentName.js"
import { isRecord } from "../../shared/guards.js"
import { prUrl } from "../../shared/prUrl.js"
import type { RepoSpec } from "../../shared/repoSpec.js"
import type { AgentPr } from "../../shared/types.js"
import type { GhResult } from "../core/gh.js"

const SECTION = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/
const ENTRY = /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/
const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/
// describeFolder shows a detached HEAD as its short hash.
const SHORT_HASH = /^[0-9a-f]{7}$/
const MAX_TITLE = 200
const SIGNED_OUT = /gh auth login|not logged in|authentication required|GH_TOKEN/i
// gh's exit code when it needs a sign-in.
const AUTH_EXIT = 4

export type GhOutcome = { kind: "ok"; pr: AgentPr | null } | { kind: "unavailable" } | { kind: "failed" }

// The url of [remote "origin"] in a .git/config; null when there is none.
export function originUrlOf(config: string): string | null {
  let inOrigin = false
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    const section = SECTION.exec(line)
    if (section) {
      inOrigin = section[1]?.toLowerCase() === "remote" && section[2] === "origin"
      continue
    }
    if (!inOrigin) continue
    const entry = ENTRY.exec(line)
    if (!entry || entry[1]?.toLowerCase() !== "url") continue
    const value = (entry[2] ?? "").trim()
    const quoted = /^"([^"]*)"/.exec(value)
    const url = quoted ? quoted[1] : value.split(/\s[#;]/)[0]
    return url?.trim() || null
  }
  return null
}

// A branch worth asking GitHub about, and safe as one gh argument.
export function isLookupBranch(branch: string | null): branch is string {
  if (branch === null || !BRANCH.test(branch) || SHORT_HASH.test(branch)) return false
  return !branch.startsWith("-") && !branch.startsWith("/") && isBranchSafeName(branch)
}

export function ghPrArgs(spec: RepoSpec, branch: string): string[] {
  return ["pr", "list", "--repo", `${spec.org}/${spec.repo}`, "--head", branch, "--state", "open", "--json", "number,title,url,state,isDraft,headRepositoryOwner", "--limit", "10"]
}

function ownerLogin(item: Record<string, unknown>): string | null {
  const owner = item.headRepositoryOwner
  return isRecord(owner) && typeof owner.login === "string" ? owner.login : null
}

// The first open PR whose branch lives in the same owner's repo; a fork's same-named branch is not it.
export function parsePrList(stdout: string, spec: RepoSpec): AgentPr | null | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed)) return undefined
  for (const item of parsed) {
    if (!isRecord(item)) continue
    const { number, title } = item
    if (typeof number !== "number" || !Number.isInteger(number) || number <= 0) continue
    if (item.state !== undefined && item.state !== "OPEN") continue
    if (ownerLogin(item)?.toLowerCase() !== spec.org.toLowerCase()) continue
    const text = typeof title === "string" ? title.trim().slice(0, MAX_TITLE) : ""
    return { number, title: text, url: prUrl(spec, number), isDraft: item.isDraft === true }
  }
  return null
}

export function ghOutcome(result: GhResult, spec: RepoSpec): GhOutcome {
  if (result.missing || result.code === AUTH_EXIT || (result.code !== 0 && SIGNED_OUT.test(result.stderr))) return { kind: "unavailable" }
  if (result.code !== 0) return { kind: "failed" }
  const pr = parsePrList(result.stdout, spec)
  return pr === undefined ? { kind: "failed" } : { kind: "ok", pr }
}

// Merged PRs from the branch, to tell whether the branch is merged.
export function ghMergedArgs(spec: RepoSpec, branch: string): string[] {
  return ["pr", "list", "--repo", `${spec.org}/${spec.repo}`, "--head", branch, "--state", "merged", "--json", "number,headRepositoryOwner", "--limit", "10"]
}

// true: a PR from the branch in the same owner's repo was merged; false: none; null: gh could not tell.
export function mergedOutcome(result: GhResult, spec: RepoSpec): boolean | null {
  if (result.missing || result.code !== 0) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  return parsed.some((item) => isRecord(item) && typeof item.number === "number" && ownerLogin(item)?.toLowerCase() === spec.org.toLowerCase())
}

export function isStale(at: number | undefined, now: number, ttlMs: number): boolean {
  return at === undefined || now - at >= ttlMs
}
