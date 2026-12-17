import type { FollowUp } from "../../src/shared/followUp.js"
import type { Job, JobInput, MissedRun, ScheduleView } from "../../src/shared/schedule.js"
import { apiFetch } from "./apiFetch.js"

function isView(value: unknown): value is ScheduleView {
  if (typeof value !== "object" || value === null) return false
  return "jobs" in value && "missed" in value && "followUps" in value && Array.isArray(value.jobs) && Array.isArray(value.missed) && Array.isArray(value.followUps)
}

export async function fetchSchedule(): Promise<{ jobs: Job[]; missed: MissedRun[]; followUps: FollowUp[] } | null> {
  try {
    const response = await apiFetch("/api/schedule", { cache: "no-store" })
    if (!response.ok) return null
    const body: unknown = await response.json()
    return isView(body) ? body : null
  } catch {
    return null
  }
}

export type SchedulerResult = { ok: true } | { ok: false; message: string; gone?: true }

async function send(method: string, url: string, body?: unknown): Promise<SchedulerResult> {
  try {
    const response = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    if (response.ok) return { ok: true }
    const text: unknown = await response.json().catch(() => null)
    const message = typeof text === "object" && text !== null && "message" in text && typeof text.message === "string" ? text.message : "Could not do that."
    return response.status === 404 ? { ok: false, message, gone: true } : { ok: false, message }
  } catch {
    return { ok: false, message: "Could not reach Got6." }
  }
}

export const addJob = (input: JobInput): Promise<SchedulerResult> => send("POST", "/api/schedule/jobs", input)
export const pauseJob = (id: string, paused: boolean): Promise<SchedulerResult> => send("PUT", `/api/schedule/jobs/${encodeURIComponent(id)}/paused`, { paused })
export const deleteJob = (id: string): Promise<SchedulerResult> => send("DELETE", `/api/schedule/jobs/${encodeURIComponent(id)}`)
export const runJob = (id: string): Promise<SchedulerResult> => send("POST", `/api/schedule/jobs/${encodeURIComponent(id)}/run`)
export const answerMissed = (id: string, answer: "run" | "skip"): Promise<SchedulerResult> => send("POST", "/api/schedule/missed", { id, answer })
