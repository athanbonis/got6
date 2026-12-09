import type { ResultState } from "./qualityGate.js"

// Quality gate: a change to the UI (web/ or site/) needs screenshots in the change. Got6's own check, pure.

const UI_FILE = /\.(tsx|jsx|css|scss|html|vue|svelte)$/i
const TEST_FILE = /(\.(test|spec)\.|(^|\/)(tests?|__tests__)\/)/i
const SCREENSHOT = /\.(png|jpe?g|webp|gif)$/i
const UI_DIR = /^(web|site)\//

export interface VisualFile {
  path: string
  status: "added" | "modified" | "deleted" | "renamed"
}

// Where else a screenshot may be: the local design reports folder (git-ignored), or a link in the PR body.
export interface VisualEvidence {
  reportShots: number
  prLink: boolean
}

export const REPORTS_DIR = ".superpowers/design/reports"

// The folder names under reports/ that belong to this change: the branch (as written and with / flattened) and the PR number.
export function reportFolders(branch: string | null, pr: number | null): string[] {
  const names: string[] = []
  const safe = (name: string): boolean => name !== "" && !name.split("/").some((part) => part === "" || part === "." || part === "..") && !/[\\:*?"<>|]/.test(name)
  if (branch !== null && safe(branch)) names.push(branch, ...(branch.includes("/") ? [branch.replace(/\//g, "-")] : []))
  if (pr !== null) names.push(String(pr), `pr-${pr}`)
  return names
}

const URL_IN_TEXT = /https?:\/\/[^\s)>\]]+/gi

// A URL in the PR body that points at screenshots: it says screenshot, sits in a design report, or is an image.
export function screenshotLink(body: string): boolean {
  return (body.match(URL_IN_TEXT) ?? []).some((url) => /screenshot|design\/reports/i.test(url) || SCREENSHOT.test(url.split(/[?#]/)[0] ?? ""))
}

const NO_SHOTS = "UI changed (web/ or site/), no screenshots: add images to the change, put them in .superpowers/design/reports/<branch or PR>/, or link a screenshot page in the PR."

// null: no UI change, nothing to check. Passes with at least one source of screenshots; otherwise fails.
export function visualResult(files: readonly VisualFile[], evidence: VisualEvidence = { reportShots: 0, prLink: false }): { state: ResultState; summary: string } | null {
  const path = (file: VisualFile): string => file.path.replace(/\\/g, "/")
  const ui = files.filter((file) => file.status !== "deleted" && UI_DIR.test(path(file)) && UI_FILE.test(path(file)) && !TEST_FILE.test(path(file)))
  if (ui.length === 0) return null
  const committed = files.filter((file) => file.status !== "deleted" && SCREENSHOT.test(path(file))).length
  const parts = [...(committed > 0 ? [`${committed} in the change`] : []), ...(evidence.reportShots > 0 ? [`${evidence.reportShots} in ${REPORTS_DIR}`] : []), ...(evidence.prLink ? ["PR link"] : [])]
  if (parts.length === 0) return { state: "fail", summary: NO_SHOTS }
  return { state: "pass", summary: `${parts.join(", ")}.` }
}
