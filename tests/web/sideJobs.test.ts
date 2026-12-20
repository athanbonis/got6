import { expect, test } from "vitest"
import type { FollowUp } from "../../src/shared/followUp.js"
import type { Job } from "../../src/shared/schedule.js"
import { formatClock } from "../../web/src/format.js"
import { shortWhen, sideJobRows } from "../../web/src/sideJobs.js"

const now = new Date(2026, 11, 19, 10, 0)
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()

function job(over: Partial<Job> = {}): Job {
  return { id: "j1", name: "Standup", message: "m", schedule: { type: "cron", cron: "0 9 * * *" }, by: "owner", paused: false, createdAt: at(1, 9), nextRun: at(20, 9), history: [], ...over } as Job
}

test("short times: today, this week, later", () => {
  expect(shortWhen(at(19, 14, 30), now)).toBe(formatClock(at(19, 14, 30)))
  expect(shortWhen(at(21, 9, 5), now)).toBe(`${new Date(at(21, 9, 5)).toLocaleDateString([], { weekday: "short" })} ${formatClock(at(21, 9, 5))}`)
  expect(shortWhen(at(30, 9), now)).toBe(new Date(at(30, 9)).toLocaleDateString([], { day: "numeric", month: "short" }))
  expect(shortWhen(null, now)).toBe("")
  expect(shortWhen("nonsense", now)).toBe("")
})

test("a job row: next run, run and pause", () => {
  const [row] = sideJobRows({ jobs: [job()], missed: [], followUps: [] }, now)
  expect(row).toMatchObject({ name: "Standup", note: shortWhen(at(20, 9), now), needs: false, quiet: false, actions: ["run", "pause", "delete"] })
  expect(row.note).toContain(formatClock(at(20, 9)))
})

test("a paused job is quiet; a job that ran is left out", () => {
  const ran = job({ id: "j2", finishedAt: at(18, 9), nextRun: null, schedule: { type: "once", at: "2026-12-18T09:00" }, history: [{ at: at(18, 9), result: "sent" }] })
  const rows = sideJobRows({ jobs: [job({ paused: true }), ran], missed: [], followUps: [] }, now)
  expect(rows.map((row) => [row.note, row.quiet, row.actions])).toEqual([["paused", true, ["run", "resume", "delete"]]])
})

test("a one-time job whose hand-over failed stays, marked failed, until deleted", () => {
  const failed = job({ finishedAt: at(18, 9), nextRun: null, schedule: { type: "once", at: "2026-12-18T09:00" }, history: [{ at: at(18, 9), result: "failed", note: "lead_paused" }] })
  const [row] = sideJobRows({ jobs: [failed], missed: [], followUps: [] }, now)
  expect(row).toMatchObject({ note: "failed", needs: true, quiet: false, actions: ["delete"] })
})

test("missed runs come first and ask for run or skip", () => {
  const rows = sideJobRows({ jobs: [job()], missed: [{ jobId: "j1", dueAt: at(19, 9) }], followUps: [] }, now)
  expect(rows[0]).toMatchObject({ name: "Standup", note: "missed", needs: true, actions: ["run", "skip"] })
  expect(rows[0]!.title).toContain("Nothing is sent until you choose")
  expect(rows).toHaveLength(2)
})

test("a lead follow-up: cancel while waiting; once finished only a failed one stays", () => {
  const follow = { id: "f1", after: { kind: "timer", minutes: 10 }, when: "any", to: { kind: "lead" }, message: "m", createdAt: at(19, 9) } as FollowUp
  const [waiting] = sideJobRows({ jobs: [], missed: [], followUps: [follow] }, now)
  expect(waiting).toMatchObject({ note: "waiting", quiet: false, actions: ["cancel"] })
  expect(waiting!.title).toContain("(by lead)")
  const finished = (result: string) => ({ ...follow, finishedAt: at(19, 9, 30), result }) as FollowUp
  expect(sideJobRows({ jobs: [], missed: [], followUps: ["sent", "dropped", "expired"].map(finished) }, now)).toEqual([])
  const [failed] = sideJobRows({ jobs: [], missed: [], followUps: [finished("failed")] }, now)
  expect(failed).toMatchObject({ note: "not sent", needs: true, actions: ["delete"] })
})
