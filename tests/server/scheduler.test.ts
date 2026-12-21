import { expect, test } from "vitest"
import { createScheduler, jobNotice, type FireResult, type ScheduleData, type SchedulerDeps } from "../../src/server/lead/scheduler.js"
import { parseScheduleFile } from "../../src/server/lead/scheduleStore.js"
import { checkJobInput, describeSchedule, MAX_JOBS, MAX_LEAD_JOBS } from "../../src/shared/schedule.js"

const local = (y: number, mo: number, d: number, h: number, mi: number): number => new Date(y, mo - 1, d, h, mi).getTime()
const pad = (n: number): string => String(n).padStart(2, "0")
const localText = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const MIN = 60_000
const DAY = 24 * 60 * MIN

function setup(start = local(2026, 12, 4, 7, 0), initial: ScheduleData | null = null, result: FireResult = { ok: true }) {
  const clock = { now: start }
  const fired: string[] = []
  const saved: ScheduleData[] = []
  const deps: SchedulerDeps = {
    initial,
    save: (data) => saved.push(data),
    now: () => clock.now,
    fire: async ({ text }) => {
      fired.push(text)
      return result
    },
  }
  const scheduler = createScheduler(deps)
  const once = (minutesAhead: number, name = "Check") => scheduler.create({ name, message: "Look at CI.", schedule: { type: "once", at: localText(clock.now + minutesAhead * MIN) } }, "owner")
  const weekdays = (name = "Brief") => scheduler.create({ name, message: "Give me the brief.", schedule: { type: "recurring", cron: "30 8 * * 1-5" } }, "owner")
  return { clock, fired, saved, scheduler, once, weekdays }
}

test("input checks: lengths, past times, bad cron, too frequent", () => {
  const now = local(2026, 12, 4, 7, 0)
  const ok = { name: "A", message: "m", schedule: { type: "once", at: localText(now + 60 * MIN) } }
  expect(checkJobInput(ok, now).ok).toBe(true)
  expect(checkJobInput({ ...ok, name: "" }, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, name: "x".repeat(61) }, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, message: "x".repeat(2001) }, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, schedule: { type: "once", at: localText(now - MIN) } }, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, schedule: { type: "once", at: "2026-13-40T99:99" } }, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, schedule: { type: "recurring", cron: "*/5 * * * *" } }, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, schedule: { type: "recurring", cron: "nope" } }, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, schedule: { type: "recurring", cron: "*/15 * * * *" } }, now).ok).toBe(true)
  expect(checkJobInput(null, now).ok).toBe(false)
  expect(checkJobInput({ ...ok, schedule: { type: "hourly" } }, now).ok).toBe(false)
})

test("describes common schedules", () => {
  expect(describeSchedule({ type: "recurring", cron: "30 8 * * 1-5" })).toBe("Every weekday, 08:30")
  expect(describeSchedule({ type: "recurring", cron: "0 10 * * 1" })).toBe("Every Monday, 10:00")
  expect(describeSchedule({ type: "recurring", cron: "*/30 * * * *" })).toBe("Every 30 minutes")
  expect(describeSchedule({ type: "recurring", cron: "0 9 1 * *" })).toBe("Cron 0 9 1 * *")
  expect(describeSchedule({ type: "once", at: "2026-12-10T09:00" })).toBe("Once, 2026-12-10 09:00")
})

test("a one-time job fires once when due and is finished", async () => {
  const { clock, fired, scheduler, once } = setup()
  expect(once(10).ok).toBe(true)
  await scheduler.tick()
  expect(fired).toEqual([])
  clock.now += 10 * MIN
  await scheduler.tick()
  await scheduler.tick()
  expect(fired).toEqual(["[Scheduled: Check] Look at CI."])
  const job = scheduler.view().jobs[0]
  expect(job?.finishedAt).toBeDefined()
  expect(job?.history.map((run) => run.result)).toEqual(["sent"])
})

test("a recurring job moves to its next time and keeps 20 runs", async () => {
  const { clock, fired, scheduler } = setup(local(2026, 12, 4, 8, 29))
  scheduler.create({ name: "Often", message: "Hi.", schedule: { type: "recurring", cron: "*/15 * * * *" } }, "owner")
  for (let i = 0; i < 30 * 15; i++) {
    clock.now += MIN
    await scheduler.tick()
  }
  expect(fired.length).toBe(30)
  expect(scheduler.view().jobs[0]?.history.length).toBe(20)
})

test("the run is saved as taken before it is handed over", async () => {
  const { clock, saved, scheduler, once } = setup()
  once(1)
  clock.now += MIN
  const before = saved.length
  const done = scheduler.tick()
  // Saved synchronously inside the tick, before fire resolves.
  expect(saved.length).toBeGreaterThan(before)
  expect(saved.at(-1)?.jobs[0]?.finishedAt).toBeDefined()
  await done
})

test("a failed hand-over is written in the history and not retried", async () => {
  const { clock, fired, scheduler, once } = setup(undefined, null, { ok: false, reason: "too_many_held" })
  once(1)
  clock.now += MIN
  await scheduler.tick()
  clock.now += MIN
  await scheduler.tick()
  expect(fired.length).toBe(1)
  expect(scheduler.view().jobs[0]?.history).toEqual([{ at: expect.any(String), result: "failed", note: "too_many_held" }])
})

test("runs missed while off wait for an answer, once per job", async () => {
  const { clock, fired, scheduler, weekdays } = setup(local(2026, 12, 1, 9, 0))
  weekdays()
  clock.now = local(2026, 12, 4, 9, 0)
  await scheduler.tick()
  expect(fired).toEqual([])
  expect(scheduler.view().missed.length).toBe(1)
  // Stays until answered, and a later tick does not add another.
  await scheduler.tick()
  expect(scheduler.view().missed.length).toBe(1)
  const id = scheduler.view().jobs[0]?.id ?? ""
  expect((await scheduler.answerMissed(id, "run")).ok).toBe(true)
  expect(fired.length).toBe(1)
  expect(scheduler.view().missed).toEqual([])
  expect((await scheduler.answerMissed(id, "run")).ok).toBe(false)
  expect(fired.length).toBe(1)
})

test("skip all and run all", async () => {
  const { clock, fired, scheduler, once, weekdays } = setup(local(2026, 12, 3, 6, 0))
  once(60)
  weekdays()
  clock.now = local(2026, 12, 4, 12, 0)
  await scheduler.tick()
  expect(scheduler.view().missed.length).toBe(2)
  await scheduler.answerMissed("all", "skip")
  expect(fired).toEqual([])
  const [first, second] = scheduler.view().jobs
  expect(first?.finishedAt).toBeDefined()
  expect(first?.history[0]?.result).toBe("skipped")
  expect(second?.nextRun).not.toBeNull()
  expect(scheduler.view().missed).toEqual([])
})

test("run all sends each missed job once", async () => {
  const { clock, fired, scheduler, once, weekdays } = setup(local(2026, 12, 3, 6, 0))
  once(60)
  weekdays()
  clock.now = local(2026, 12, 4, 12, 0)
  await scheduler.tick()
  await scheduler.answerMissed("all", "run")
  expect(fired.length).toBe(2)
  await scheduler.answerMissed("all", "run")
  expect(fired.length).toBe(2)
})

test("runs missed more than 7 days ago are skipped without a notice", async () => {
  const { clock, fired, scheduler, once, weekdays } = setup(local(2026, 11, 20, 6, 0))
  once(60)
  weekdays()
  clock.now = local(2026, 12, 4, 12, 0)
  await scheduler.tick()
  expect(fired).toEqual([])
  expect(scheduler.view().missed).toEqual([])
  const [first, second] = scheduler.view().jobs
  expect(first?.finishedAt).toBeDefined()
  expect(second?.history[0]?.result).toBe("skipped")
})

test("a run a few minutes late still goes", async () => {
  const { clock, fired, scheduler, once } = setup()
  once(5)
  clock.now += 9 * MIN
  await scheduler.tick()
  expect(fired.length).toBe(1)
})

test("finished one-time jobs are removed after 7 days", async () => {
  const { clock, scheduler, once } = setup()
  once(1)
  clock.now += MIN
  await scheduler.tick()
  clock.now += 6 * DAY
  await scheduler.tick()
  expect(scheduler.view().jobs.length).toBe(1)
  clock.now += 2 * DAY
  await scheduler.tick()
  expect(scheduler.view().jobs.length).toBe(0)
})

test("paused jobs do not run; resuming a recurring job waits for its next time", async () => {
  const { clock, fired, scheduler, weekdays } = setup(local(2026, 12, 4, 8, 0))
  weekdays()
  const id = scheduler.view().jobs[0]?.id ?? ""
  scheduler.setPaused(id, true)
  clock.now = local(2026, 12, 4, 8, 31)
  await scheduler.tick()
  expect(fired).toEqual([])
  expect(scheduler.view().missed).toEqual([])
  scheduler.setPaused(id, false)
  expect(scheduler.view().jobs[0]?.nextRun).toBe(new Date(local(2026, 12, 7, 8, 30)).toISOString())
})

test("run now sends once; a recurring job keeps its schedule, a one-time job is done", async () => {
  const { fired, scheduler, once, weekdays } = setup()
  once(60)
  weekdays()
  const [one, rec] = scheduler.view().jobs
  const next = rec?.nextRun
  await scheduler.runNow(rec?.id ?? "")
  await scheduler.runNow(one?.id ?? "")
  expect(fired.length).toBe(2)
  const after = scheduler.view().jobs
  expect(after[1]?.nextRun).toBe(next)
  expect(after[0]?.finishedAt).toBeDefined()
  expect((await scheduler.runNow(one?.id ?? "")).ok).toBe(false)
  expect((await scheduler.runNow("nope")).ok).toBe(false)
})

test("delete removes the job and its notice", async () => {
  const { clock, scheduler, weekdays } = setup(local(2026, 12, 1, 9, 0))
  weekdays()
  clock.now = local(2026, 12, 4, 9, 0)
  await scheduler.tick()
  const id = scheduler.view().jobs[0]?.id ?? ""
  expect(scheduler.remove(id).ok).toBe(true)
  expect(scheduler.view()).toEqual({ jobs: [], missed: [], followUps: [] })
  expect(scheduler.remove(id).ok).toBe(false)
})

test("at most 20 jobs, and 5 active from the lead", () => {
  const { clock, scheduler } = setup()
  const input = (n: number) => ({ name: `j${n}`, message: "m", schedule: { type: "once", at: localText(clock.now + (n + 1) * MIN) } })
  for (let n = 0; n < MAX_LEAD_JOBS; n++) expect(scheduler.create(input(n), "lead").ok).toBe(true)
  expect(scheduler.create(input(9), "lead").ok).toBe(false)
  expect(scheduler.activeByLead()).toBe(MAX_LEAD_JOBS)
  // The owner is not held to the lead's limit.
  for (let n = MAX_LEAD_JOBS; n < MAX_JOBS; n++) expect(scheduler.create(input(n), "owner").ok).toBe(true)
  expect(scheduler.create(input(30), "owner").ok).toBe(false)
})

test("jobs survive a restart through the file", async () => {
  const first = setup()
  first.once(60)
  first.weekdays()
  const text = JSON.stringify(first.saved.at(-1))
  const loaded = parseScheduleFile(text)
  expect(loaded?.jobs.length).toBe(2)
  const second = setup(first.clock.now, loaded)
  expect(second.scheduler.view()).toEqual(first.scheduler.view())
})

test("a damaged file reads as no file; bad entries are dropped", () => {
  expect(parseScheduleFile(null)).toBeNull()
  expect(parseScheduleFile("{")).toBeNull()
  expect(parseScheduleFile(JSON.stringify({ version: 2, jobs: [] }))).toBeNull()
  const kept = parseScheduleFile(JSON.stringify({ version: 1, jobs: [{ id: "x" }, { id: "j1", name: "n", message: "m", schedule: { type: "once", at: "2026-12-10T09:00" }, by: "lead", createdAt: "2026-12-04T00:00:00.000Z", nextRun: "bad" }], missed: [{ jobId: "gone", dueAt: "x" }] }))
  expect(kept?.jobs.map((job) => job.id)).toEqual(["j1"])
  expect(kept?.jobs[0]?.nextRun).toBeNull()
  expect(kept?.missed).toEqual([])
})

test("the message the lead gets names the job", () => {
  expect(jobNotice({ name: "Brief", message: "Go." })).toEqual({ text: "[Scheduled: Brief] Go.", line: "Scheduled: Brief" })
})
