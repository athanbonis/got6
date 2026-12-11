import { readdir } from "node:fs/promises"
import path from "node:path"
import type { RepoSpec } from "../../shared/repoSpec.js"
import type { AgentPr } from "../../shared/types.js"
import { REPORTS_DIR, reportFolders, screenshotLink, type VisualEvidence } from "../../shared/visualGate.js"
import type { GhRunner } from "../core/gh.js"

// Where a UI change may show its screenshots besides the change itself: the worktree's design reports folder and the PR body.

const IMAGE = /\.(png|jpe?g|webp|gif)$/i
const MAX_DEPTH = 3
const MAX_ENTRIES = 500

async function countImages(dir: string, depth: number, budget: { left: number }): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  let count = 0
  for (const entry of entries) {
    if (budget.left-- <= 0) return count
    if (entry.isFile() && IMAGE.test(entry.name)) count++
    else if (entry.isDirectory() && depth < MAX_DEPTH) count += await countImages(path.join(dir, entry.name), depth + 1, budget)
  }
  return count
}

// Images under reports/<branch or PR>/ in the worktree, read from disk (git-ignored, so never in the change set).
export async function countReportShots(folder: string, branch: string | null, pr: number | null): Promise<number> {
  const root = path.resolve(folder, REPORTS_DIR)
  const budget = { left: MAX_ENTRIES }
  let total = 0
  for (const name of reportFolders(branch, pr)) {
    const dir = path.resolve(root, name)
    if (dir !== root && dir.startsWith(root + path.sep)) total += await countImages(dir, 0, budget)
  }
  return total
}

export async function prBodyHasScreenshots(run: GhRunner, spec: RepoSpec, prNumber: number): Promise<boolean> {
  const reply = await run(["pr", "view", String(prNumber), "--repo", `${spec.org}/${spec.repo}`, "--json", "body"]).catch(() => null)
  if (reply === null || reply.missing || reply.code !== 0) return false
  try {
    const parsed: unknown = JSON.parse(reply.stdout)
    const body = typeof parsed === "object" && parsed !== null && "body" in parsed ? parsed.body : null
    return typeof body === "string" && screenshotLink(body)
  } catch {
    return false
  }
}

export interface VisualEvidenceInput {
  folder: string
  branch: string | null
  pr: AgentPr | null
  spec: RepoSpec | null
  gh: GhRunner | null
}

export async function readVisualEvidence(input: VisualEvidenceInput): Promise<VisualEvidence> {
  const reportShots = await countReportShots(input.folder, input.branch, input.pr?.number ?? null)
  const prLink = input.pr !== null && input.spec !== null && input.gh !== null && (await prBodyHasScreenshots(input.gh, input.spec, input.pr.number))
  return { reportShots, prLink }
}
