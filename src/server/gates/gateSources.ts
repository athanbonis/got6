import { readdir } from "node:fs/promises"
import path from "node:path"
import type { Found, GateSlot, SlotResult } from "../../shared/qualityGate.js"
import { isRecord } from "../../shared/guards.js"
import type { RepoSpec } from "../../shared/repoSpec.js"
import { isRemotePath, readBoundedFile } from "../core/folders.js"
import { skillSlots, stepSlots } from "./gateDetect.js"
import type { InstalledSkill } from "../engine/skillFinder.js"
import type { GhRunner } from "../core/gh.js"

// Quality gate: what the repo already has. CI is read, never re-run; skills are listed by the agent kind and filled by what they declare
// (agent-neutral here). Repo hooks are read as text only and never run; Claude Code settings files are never read.

const SECURITY = /osv|trufflehog|gitleaks|secret|security|codeql|snyk|semgrep|dependabot|audit/i
const HEALTH = /code[ _-]?health|codescene|sonar|code[ _-]?quality/i
const REVIEW = /code[ _-]?review|pr[ _-]?review|review/i
const TESTS = /\b(tests?|jest|vitest|pytest|unit|e2e|spec|rspec)\b|[-_ ]tests?\b|tests?[-_ ]/i

// Which slot a CI check or workflow name fills; null for a build, lint or deploy.
export function classifyCheck(name: string): GateSlot | null {
  if (SECURITY.test(name)) return "security"
  if (HEALTH.test(name)) return "health"
  if (REVIEW.test(name)) return "review"
  if (TESTS.test(name)) return "tests"
  return null
}

export type SkillFinder = (name: string) => Promise<string | null>

// The installed skills as the slots their own name and description say they fill; the command is what an agent is asked to run.
export function skillFound(skills: readonly InstalledSkill[]): Found[] {
  return skills.flatMap((skill) => skillSlots(skill.name, skill.description).map((slot): Found => ({ slot, source: { kind: "skill", name: skill.name, command: skill.command } })))
}

const NAME_LINE = /^name:\s*["']?([^"'\r\n#]{1,80}?)["']?\s*(?:#.*)?$/m
const MAX_WORKFLOW_BYTES = 32 * 1024
const MAX_WORKFLOWS = 40

// A workflow file's slot by its name line, else its file name.
export function workflowFound(entries: readonly { file: string; text: string }[]): Found[] {
  const found: Found[] = []
  for (const entry of entries) {
    const label = NAME_LINE.exec(entry.text)?.[1]?.trim() ?? entry.file.replace(/\.ya?ml$/i, "")
    const named = classifyCheck(label) ?? classifyCheck(entry.file) ?? classifyUses(entry.text)
    // The tools its steps run fill more slots, whatever the workflow is called.
    const slots = new Set<GateSlot>([...(named === null ? [] : [named]), ...stepSlots(entry.text)])
    for (const slot of slots) found.push({ slot, source: { kind: "ci", name: label } })
  }
  return found
}

// Third-party actions a workflow calls, when its own names say nothing.
function classifyUses(text: string): GateSlot | null {
  const uses = [...text.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)].map((match) => match[1] ?? "")
  return uses.map((use) => (SECURITY.test(use) ? ("security" as const) : null)).find((slot) => slot !== null) ?? null
}

// .github/workflows/*.yml of a local checkout; empty for a share or a checkout with none.
export async function readWorkflows(folder: string): Promise<{ file: string; text: string }[]> {
  if (folder === "" || !path.isAbsolute(folder) || isRemotePath(folder)) return []
  const dir = path.join(folder, ".github", "workflows")
  let names: string[]
  try {
    names = (await readdir(dir)).filter((name) => /\.ya?ml$/i.test(name)).slice(0, MAX_WORKFLOWS)
  } catch {
    return []
  }
  const entries: { file: string; text: string }[] = []
  for (const file of names) {
    const text = await readBoundedFile(path.join(dir, file), MAX_WORKFLOW_BYTES)
    if (text !== null) entries.push({ file, text })
  }
  return entries
}

export function ghChecksArgs(spec: RepoSpec, prNumber: number): string[] {
  return ["pr", "checks", String(prNumber), "--repo", `${spec.org}/${spec.repo}`, "--json", "name,bucket"]
}

export interface CiCheck {
  name: string
  // gh's own buckets.
  bucket: string
}

export function parseChecks(stdout: string): CiCheck[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  return parsed.flatMap((entry): CiCheck[] => (isRecord(entry) && typeof entry.name === "string" && typeof entry.bucket === "string" ? [{ name: entry.name, bucket: entry.bucket }] : []))
}

// CI checks as slot results, one per slot: any failure fails it, any pending one keeps it running.
export function ciResults(checks: readonly CiCheck[]): { found: Found[]; results: SlotResult[] } {
  const found: Found[] = []
  const results: SlotResult[] = []
  const slots = new Set<GateSlot>()
  for (const check of checks) {
    const slot = classifyCheck(check.name)
    if (slot !== null) slots.add(slot)
  }
  for (const slot of slots) {
    const mine = checks.filter((check) => classifyCheck(check.name) === slot)
    const failed = mine.filter((check) => check.bucket === "fail" || check.bucket === "cancel")
    const pending = mine.filter((check) => check.bucket === "pending")
    const name = mine.map((check) => check.name).slice(0, 2).join(", ")
    const source = { kind: "ci", name } as const
    found.push({ slot, source })
    if (failed.length > 0) results.push({ slot, state: "fail", summary: `${failed.map((check) => check.name).slice(0, 2).join(", ")} failed`, source, ...(slot === "security" ? { severe: true } : {}) })
    else if (pending.length > 0) results.push({ slot, state: "running", summary: `${pending.length} of ${mine.length} still running`, source })
    else results.push({ slot, state: "pass", summary: `${mine.length} check${mine.length === 1 ? "" : "s"} pass`, source })
  }
  return { found, results }
}

export type CiRead = { ok: true; found: Found[]; results: SlotResult[] } | { ok: false }

// The PR's own checks, read with the signed-in owner's gh. A missing gh or a failed read is "not read", never a pass.
export async function readCi(run: GhRunner, spec: RepoSpec, prNumber: number): Promise<CiRead> {
  const reply = await run(ghChecksArgs(spec, prNumber)).catch(() => null)
  // gh exits 8 while checks are pending; the JSON is still there.
  if (reply === null || reply.missing || (reply.code !== 0 && reply.code !== 8)) return { ok: false }
  const checks = parseChecks(reply.stdout)
  return checks === null ? { ok: false } : { ok: true, ...ciResults(checks) }
}
