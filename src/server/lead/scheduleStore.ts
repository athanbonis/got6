import { mkdir } from "node:fs/promises"
import path from "node:path"
import { MAX_FOLLOW_UPS } from "../../shared/followUp.js"
import { MAX_HISTORY, MAX_JOBS, type Job, type MissedRun, type RunRecord, type Schedule } from "../../shared/schedule.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { parseFollowUp } from "./followUpParse.js"
import type { ScheduleData } from "./scheduler.js"

// Scheduler: the jobs file, schedule.json in this desk's data folder (one file per desk). Written by Got6 only.

export const SCHEDULE_FILE = "schedule.json"

export interface ScheduleStore {
  initial: ScheduleData | null
  save: (data: ScheduleData) => void
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

function parseSchedule(value: unknown): Schedule | null {
  if (typeof value !== "object" || value === null) return null
  const one = value as Record<string, unknown>
  if (one.type === "once" && text(one.at) !== null) return { type: "once", at: String(one.at) }
  if (one.type === "recurring" && text(one.cron) !== null) return { type: "recurring", cron: String(one.cron) }
  return null
}

function parseRun(value: unknown): RunRecord | null {
  if (typeof value !== "object" || value === null) return null
  const one = value as Record<string, unknown>
  const at = text(one.at)
  if (at === null || (one.result !== "sent" && one.result !== "failed" && one.result !== "skipped")) return null
  return { at, result: one.result, ...(typeof one.note === "string" ? { note: one.note } : {}) }
}

function parseJob(value: unknown): Job | null {
  if (typeof value !== "object" || value === null) return null
  const one = value as Record<string, unknown>
  const id = text(one.id)
  const name = text(one.name)
  const message = text(one.message)
  const schedule = parseSchedule(one.schedule)
  const createdAt = text(one.createdAt)
  if (id === null || name === null || message === null || schedule === null || createdAt === null) return null
  if (one.by !== "owner" && one.by !== "lead") return null
  const nextRun = text(one.nextRun)
  const history = (Array.isArray(one.history) ? one.history : []).flatMap((run) => parseRun(run) ?? []).slice(-MAX_HISTORY)
  return {
    id,
    name,
    message,
    schedule,
    by: one.by,
    paused: one.paused === true,
    createdAt,
    nextRun: nextRun !== null && Number.isFinite(Date.parse(nextRun)) ? nextRun : null,
    ...(text(one.lastRun) === null ? {} : { lastRun: String(one.lastRun) }),
    ...(text(one.finishedAt) === null ? {} : { finishedAt: String(one.finishedAt) }),
    history,
  }
}

function parseMissed(value: unknown): MissedRun | null {
  if (typeof value !== "object" || value === null) return null
  const one = value as Record<string, unknown>
  const jobId = text(one.jobId)
  const dueAt = text(one.dueAt)
  return jobId === null || dueAt === null ? null : { jobId, dueAt }
}

// A damaged or foreign file reads as no file; a bad entry is dropped.
export function parseScheduleFile(raw: string | null): ScheduleData | null {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (typeof parsed !== "object" || parsed === null) return null
    const one = parsed as Record<string, unknown>
    if (one.version !== 1) return null
    const jobs = (Array.isArray(one.jobs) ? one.jobs : []).flatMap((job) => parseJob(job) ?? []).slice(0, 2 * MAX_JOBS)
    const missed = (Array.isArray(one.missed) ? one.missed : []).flatMap((entry) => parseMissed(entry) ?? []).filter((entry) => jobs.some((job) => job.id === entry.jobId))
    // Older files have no followUps.
    const followUps = (Array.isArray(one.followUps) ? one.followUps : []).flatMap((entry) => parseFollowUp(entry) ?? []).slice(0, 2 * MAX_FOLLOW_UPS)
    return { version: 1, jobs, missed, followUps }
  } catch {
    return null
  }
}

export async function openSchedule(dir: string): Promise<ScheduleStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, SCHEDULE_FILE)
  const initial = parseScheduleFile(await readOptional(file))
  let queue: Promise<unknown> = Promise.resolve()
  return {
    initial,
    // In order, one at a time; a failed write is dropped (the next save carries everything).
    save: (data) => {
      queue = queue.then(() => writeAtomically(file, JSON.stringify(data, null, 2))).catch(() => undefined)
    },
  }
}
