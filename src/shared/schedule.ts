import type { FollowUp } from "./followUp.js"
import { nextAfter, parseCron, shortestGap } from "./cron.js"

// Scheduler: timed jobs that wake the lead with one message. Types, limits and checks shared by server and page. Pure.

export const MAX_JOBS = 20
export const MAX_LEAD_JOBS = 5
export const MAX_NAME = 60
export const MAX_MESSAGE = 2000
export const MIN_GAP_MS = 15 * 60_000
export const MAX_HISTORY = 20
export const KEEP_FINISHED_MS = 7 * 24 * 3_600_000
export const MISSED_LIMIT_MS = 7 * 24 * 3_600_000
// A run this late still counts as on time (the check runs once a minute).
export const GRACE_MS = 5 * 60_000
// A one-time job may be set at most this far ahead.
export const MAX_AHEAD_MS = 2 * 366 * 24 * 3_600_000

export type Schedule = { type: "once"; at: string } | { type: "recurring"; cron: string }
export type JobBy = "owner" | "lead"
export type RunResult = "sent" | "failed" | "skipped"

export interface RunRecord {
  at: string
  result: RunResult
  note?: string
}

export interface Job {
  id: string
  name: string
  message: string
  schedule: Schedule
  by: JobBy
  paused: boolean
  createdAt: string
  // The next run (ISO, UTC); null for a finished or missed one-time job.
  nextRun: string | null
  lastRun?: string
  // A one-time job that ran or was skipped; removed 7 days later.
  finishedAt?: string
  history: RunRecord[]
}

export interface MissedRun {
  jobId: string
  dueAt: string
}

export interface ScheduleView {
  jobs: Job[]
  missed: MissedRun[]
  followUps: FollowUp[]
}

export interface JobInput {
  name: string
  message: string
  schedule: Schedule
}

export type JobCheck = { ok: true; input: JobInput } | { ok: false; error: string }

const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/

// A local "YYYY-MM-DDTHH:MM" to ms in the computer's time zone; null when not a real time.
export function parseLocal(text: string): number | null {
  const found = LOCAL_TIME.exec(text.trim())
  if (!found) return null
  const [y, mo, d, h, mi] = found.slice(1).map(Number)
  if (y === undefined || mo === undefined || d === undefined || h === undefined || mi === undefined) return null
  const date = new Date(y, mo - 1, d, h, mi)
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null
  return date.getTime()
}

const pad = (n: number): string => String(n).padStart(2, "0")

export function formatLocal(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function oneLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const text = value.replace(/\s+/g, " ").trim()
  return text === "" || text.length > max ? null : text
}

function field(object: object, key: string): unknown {
  return (object as Record<string, unknown>)[key]
}

// Everything a job carries, checked: name, message, once-time (in the future, not far) or cron (valid, no more often than every 15 minutes).
export function checkJobInput(raw: unknown, now: number): JobCheck {
  if (typeof raw !== "object" || raw === null) return { ok: false, error: "Send a name, a message and a schedule." }
  const name = oneLine(field(raw, "name"), MAX_NAME)
  if (name === null) return { ok: false, error: `name: 1 to ${MAX_NAME} characters.` }
  const text = field(raw, "message")
  const message = typeof text === "string" ? text.trim() : ""
  if (message === "" || message.length > MAX_MESSAGE) return { ok: false, error: `message: 1 to ${MAX_MESSAGE} characters.` }
  const schedule = field(raw, "schedule")
  if (typeof schedule !== "object" || schedule === null) return { ok: false, error: "schedule: once or recurring." }
  const kind = field(schedule, "type")
  if (kind === "once") {
    const at = field(schedule, "at")
    const ms = typeof at === "string" ? parseLocal(at) : null
    if (ms === null) return { ok: false, error: "schedule.at: a local time like 2026-12-10T09:00." }
    if (ms <= now) return { ok: false, error: "schedule.at: must be in the future." }
    if (ms > now + MAX_AHEAD_MS) return { ok: false, error: "schedule.at: at most 2 years ahead." }
    return { ok: true, input: { name, message, schedule: { type: "once", at: formatLocal(ms) } } }
  }
  if (kind === "recurring") {
    const cronText = field(schedule, "cron")
    const cron = typeof cronText === "string" ? parseCron(cronText) : null
    if (typeof cronText !== "string" || cron === null) return { ok: false, error: "schedule.cron: five fields, like 30 8 * * 1-5." }
    if (nextAfter(cron, now) === null) return { ok: false, error: "schedule.cron: it never runs." }
    const gap = shortestGap(cron, now)
    if (gap !== null && gap < MIN_GAP_MS) return { ok: false, error: "schedule.cron: no more often than every 15 minutes." }
    return { ok: true, input: { name, message, schedule: { type: "recurring", cron: cronText.trim().replace(/\s+/g, " ") } } }
  }
  return { ok: false, error: "schedule.type: once or recurring." }
}

// The first run of a schedule: the set time for a one-time job, else the next after now; null when none.
export function firstRun(schedule: Schedule, now: number): number | null {
  if (schedule.type === "once") return parseLocal(schedule.at)
  const cron = parseCron(schedule.cron)
  return cron === null ? null : nextAfter(cron, now)
}

export function nextRunAfter(schedule: Schedule, after: number): number | null {
  if (schedule.type === "once") return null
  const cron = parseCron(schedule.cron)
  return cron === null ? null : nextAfter(cron, after)
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

// Plain words for the common shapes; the cron text itself for any other.
export function describeSchedule(schedule: Schedule): string {
  if (schedule.type === "once") return `Once, ${schedule.at.replace("T", " ").slice(0, 16)}`
  const [m = "", h = "", dom = "", mon = "", dow = ""] = schedule.cron.trim().split(/\s+/)
  const time = /^\d+$/.test(m) && /^\d+$/.test(h) ? `${pad(Number(h))}:${pad(Number(m))}` : null
  if (m.startsWith("*/") && h === "*" && dom === "*" && mon === "*" && dow === "*") return `Every ${m.slice(2)} minutes`
  if (m === "0" && h === "*" && dom === "*" && mon === "*" && dow === "*") return "Every hour"
  if (time !== null && dom === "*" && mon === "*") {
    if (dow === "*") return `Every day, ${time}`
    if (dow === "1-5") return `Every weekday, ${time}`
    if (/^[0-7]$/.test(dow)) return `Every ${DAYS[Number(dow) % 7] ?? dow}, ${time}`
  }
  return `Cron ${schedule.cron}`
}
