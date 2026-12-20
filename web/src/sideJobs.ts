import { followUpLine, followUpState, type FollowUp } from "../../src/shared/followUp.js"
import type { Job, MissedRun } from "../../src/shared/schedule.js"
import { formatClock } from "./format.js"

// The sidebar's Scheduled section: only what still matters. Missed runs, upcoming and paused jobs, waiting follow-ups,
// and finished ones whose message could not be handed over. Jobs that ran and other finished follow-ups are left out. Pure.

export type SideJobAction = "run" | "pause" | "resume" | "delete" | "skip" | "cancel"

export interface SideJobRow {
  key: string
  // The job or follow-up id the actions take.
  id: string
  name: string
  // Short text at the row's right: when it runs next, or its state.
  note: string
  // A missed run waits for the owner.
  needs: boolean
  // Paused.
  quiet: boolean
  // Full words for the row's title and screen readers.
  title: string
  actions: SideJobAction[]
}

// "14:30" today, "Mon 14:30" within a week, "12 Jan" further out. In the device's own clock and words.
export function shortWhen(iso: string | null, now: Date): string {
  if (iso === null) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const at = new Date(ms)
  const time = formatClock(iso)
  if (at.toDateString() === now.toDateString()) return time
  const days = (ms - now.getTime()) / 86_400_000
  if (days > -6 && days < 6) return `${at.toLocaleDateString([], { weekday: "short" })} ${time}`
  return at.toLocaleDateString([], { day: "numeric", month: "short" })
}

// A finished one-time job whose hand-over failed: kept until deleted, so the owner sees it.
const jobFailed = (job: Job): boolean => job.finishedAt !== undefined && job.history.at(-1)?.result === "failed"

function jobRow(job: Job, now: Date): SideJobRow {
  const finished = job.finishedAt !== undefined
  const note = finished ? "failed" : job.paused ? "paused" : shortWhen(job.nextRun, now)
  const actions: SideJobAction[] = []
  if (!finished) actions.push("run")
  if (!finished && !(job.schedule.type === "once" && job.nextRun === null)) actions.push(job.paused ? "resume" : "pause")
  actions.push("delete")
  return { key: `job:${job.id}`, id: job.id, name: job.name, note, needs: finished, quiet: !finished && job.paused, title: `${job.name}${job.by === "lead" ? " (by lead)" : ""}${note === "" ? "" : `, ${note}`}`, actions }
}

function missedRow(missed: MissedRun, names: ReadonlyMap<string, string>, now: Date): SideJobRow {
  const name = names.get(missed.jobId) ?? "Job"
  return { key: `missed:${missed.jobId}:${missed.dueAt}`, id: missed.jobId, name, note: "missed", needs: true, quiet: false, title: `${name}: missed run, due ${shortWhen(missed.dueAt, now)}. Nothing is sent until you choose.`, actions: ["run", "skip"] }
}

function followUpRow(followUp: FollowUp): SideJobRow {
  const waiting = followUp.finishedAt === undefined
  const name = followUpLine(followUp)
  const note = followUpState(followUp)
  return { key: `follow:${followUp.id}`, id: followUp.id, name, note, needs: !waiting, quiet: false, title: `${name} (by lead), ${note}`, actions: [waiting ? "cancel" : "delete"] }
}

// A follow-up still waiting, or one whose message could not be handed over.
const followUpShown = (followUp: FollowUp): boolean => followUp.finishedAt === undefined || followUp.result === "failed"

// Missed runs first, then jobs, then the lead's follow-ups.
export function sideJobRows(view: { jobs: readonly Job[]; missed: readonly MissedRun[]; followUps: readonly FollowUp[] }, now: Date): SideJobRow[] {
  const names = new Map(view.jobs.map((job) => [job.id, job.name]))
  const jobs = view.jobs.filter((job) => job.finishedAt === undefined || jobFailed(job))
  return [...view.missed.map((missed) => missedRow(missed, names, now)), ...jobs.map((job) => jobRow(job, now)), ...view.followUps.filter(followUpShown).map(followUpRow)]
}

// The folded rail's clock gets a dot: a missed run or a failed job or follow-up waits for the owner.
export function sideJobsNeedYou(rows: readonly Pick<SideJobRow, "needs">[]): boolean {
  return rows.some((row) => row.needs)
}
