import type { InstallPlanView, InstallTool, InstallView } from "../../src/shared/install.js"
import { isInstallTool } from "../../src/shared/install.js"

// What Setup shows for installing one tool, as plain data. Nothing here sends anything.

export type InstallUi =
  | { kind: "none" }
  // Install is one click. note: why this offer carries a line (an earlier try was interrupted).
  | { kind: "offer"; command: string; edits: string | null; blocked: string | null; note: string | null }
  // Got6 does not run it: the owner does. why says what is missing.
  | { kind: "copy"; command: string; why: string; edits: string | null }
  | { kind: "link"; why: string; link: string }
  | { kind: "running"; output: string; startedAt: number | null }
  | { kind: "ended"; how: "failed" | "cancelled"; reason: string; output: string; command: string | null; edits: string | null }
  | { kind: "done" }

// "Installed" stays on the page this long; after that the tool's own check is the truth.
export const DONE_FOR_MS = 10 * 60 * 1000

export function isToolId(id: string): id is InstallTool {
  return isInstallTool(id)
}

export function installUi(view: InstallView | null, id: string, missing: boolean, onHost: boolean, now: number): InstallUi {
  if (!onHost || view === null || !isInstallTool(id)) return { kind: "none" }
  const plan: InstallPlanView | undefined = view.plans.find((candidate) => candidate.tool === id)
  if (plan === undefined) return { kind: "none" }
  const job = view.job
  const mine = job.tool === id
  if (mine && job.phase === "running") return { kind: "running", output: job.output, startedAt: job.startedAt }
  if (mine && job.phase === "done" && job.endedAt !== null && now - job.endedAt < DONE_FOR_MS) return { kind: "done" }
  if (!missing) return { kind: "none" }
  if (mine && (job.phase === "failed" || job.phase === "cancelled")) {
    return { kind: "ended", how: job.phase, reason: job.reason ?? "It did not finish.", output: job.output, command: plan.command, edits: plan.edits }
  }
  if (plan.mode === "link") return { kind: "link", why: plan.why ?? "", link: plan.link }
  if (plan.mode === "copy" && plan.command !== null) return { kind: "copy", command: plan.command, why: plan.why ?? "", edits: plan.edits }
  if (plan.command === null) return { kind: "none" }
  const blocked = job.phase === "running" ? "Another install is running." : null
  const note = mine && job.phase === "interrupted" ? "The last install was interrupted. Check again, or install again." : null
  return { kind: "offer", command: plan.command, edits: plan.edits, blocked, note }
}

// The page's own tool states and the install job's end: whether the tool's check should run again now.
export function shouldRecheck(before: InstallView | null, after: InstallView): InstallTool | null {
  if (before === null || before.job.phase !== "running" || after.job.phase === "running" || after.job.tool === null) return null
  return after.job.tool
}

export function elapsed(startedAt: number | null, now: number): string {
  if (startedAt === null) return ""
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`
}

// The last lines of the installer's output, so a running install shows it is alive.
export function lastLines(output: string, count: number): string {
  return output.split("\n").filter((line) => line.trim() !== "").slice(-count).join("\n")
}
