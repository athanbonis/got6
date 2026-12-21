import { readFile, rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, expect, test } from "vitest"
import { checkRun, followUpDroppedNotice, followUpNotice, FOLLOW_UP_MAX_WAIT_MS, LEAD_PAUSED_REASON, followUpLine, followUpState, MAX_FOLLOW_UPS, type FollowAgent, type FollowUpInput } from "../../src/shared/followUp.js"
import type { Message } from "../../src/shared/types.js"
import { ghReadsOnly } from "../../src/server/lead/ghReads.js"
import type { GhRunner } from "../../src/server/core/gh.js"
import { checkFollowUpArgs } from "../../src/server/lead/followUpArgs.js"
import { agentOutcome, parseRunView, runOutcome, runViewArgs, type RunView } from "../../src/server/lead/followUpWatch.js"
import { createScheduler, type FireResult, type ScheduleData } from "../../src/server/lead/scheduler.js"
import type { PrFacts } from "../../src/shared/prWatch.js"
import { tempDir } from "./tempDir.js"
import { openSchedule, parseScheduleFile, SCHEDULE_FILE } from "../../src/server/lead/scheduleStore.js"

const MIN = 60_000
const START = Date.parse("2026-12-10T08:00:00Z")
const iso = (ms: number): string => new Date(ms).toISOString()
const ana: FollowAgent = { paneId: "w1:p1", workspaceId: "w1", name: "Ana", space: "api" }
const bob: FollowAgent = { paneId: "w1:p2", workspaceId: "w1", name: "Bob", space: "api" }

const digest = (status: string): string => `All set.\n\nDigest:\nstatus: ${status}\nPR: none\ntests: ok\nchanged: a\nopen question: none`
const reply = (paneId: string, at: number, text: string): Message => ({ kind: "reply", id: `r${at}`, workspaceId: "w1", paneId, agentName: "x", agentType: "claude", at: iso(at), text, transcriptPath: "" })

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function setup(initial: ScheduleData | null = null, options: { run?: RunView | null | "throw"; agent?: FireResult } = {}, prRead: { facts: PrFacts | null } = { facts: null }) {
  const clock = { now: START }
  const messages: Message[] = []
  const events: string[] = []
  const saved: ScheduleData[] = []
  const toLead: string[] = []
  const toAgent: { to: string; text: string }[] = []
  const state: { run: RunView | null | "throw"; agent: FireResult; paused: boolean } = { run: options.run ?? null, agent: options.agent ?? { ok: true }, paused: false }
  const scheduler = createScheduler({
    initial,
    save: (data) => {
      saved.push(data)
      events.push(`save:${data.followUps.map((one) => one.result ?? "waiting").join(",")}`)
    },
    now: () => clock.now,
    fire: async ({ text }) => {
      events.push("lead")
      toLead.push(text)
      return { ok: true }
    },
    followUps: {
      agentOutcome: (paneId, since) => agentOutcome(messages, paneId, since),
      runView: async () => {
        if (state.run === "throw") throw new Error("gh down")
        return state.run
      },
      prFacts: async () => prRead.facts,
      sendToAgent: async (to, text) => {
        events.push("agent")
        toAgent.push({ to: to.name, text })
        return state.agent
      },
      leadPaused: () => state.paused,
    },
  })
  const input = (change: Partial<FollowUpInput> = {}): FollowUpInput => ({ after: { kind: "agent", ...ana }, when: "any", to: { kind: "agent", ...bob }, message: "Review Ana's PR.", ...change })
  return { clock, messages, events, saved, toLead, toAgent, state, scheduler, input, prRead }
}

test("an agent counts as finished at its first done or failed digest after the follow-up", async () => {
  const t = setup()
  expect(t.scheduler.createFollowUp(t.input()).ok).toBe(true)
  t.messages.push(reply("w1:p1", START - MIN, digest("done")))
  t.messages.push(reply("w1:p1", START + MIN, "Still working, no digest."))
  t.messages.push(reply("w1:p1", START + 2 * MIN, digest("blocked")))
  t.messages.push(reply("w1:p1", START + 3 * MIN, digest("decision")))
  t.messages.push(reply("w1:p9", START + 3 * MIN, digest("done")))
  t.clock.now = START + 5 * MIN
  await t.scheduler.tick()
  expect(t.toAgent).toEqual([])
  t.messages.push(reply("w1:p1", START + 6 * MIN, digest("done")))
  t.clock.now = START + 7 * MIN
  await t.scheduler.tick()
  expect(t.toAgent).toEqual([{ to: "Bob", text: "Review Ana's PR." }])
})

test("done is success, failed is failure, and when filters", () => {
  const since = iso(START)
  expect(agentOutcome([reply("p", START + 1, digest("done"))], "p", since)).toBe("success")
  expect(agentOutcome([reply("p", START + 1, digest("failed"))], "p", since)).toBe("failure")
  expect(agentOutcome([reply("p", START + 1, digest("blocked"))], "p", since)).toBeNull()
  expect(agentOutcome([reply("p", START + 1, digest("blocked")), reply("p", START + 2, digest("failed"))], "p", since)).toBe("failure")
})

test("a reply that came while Got6 was down is found after a restart", async () => {
  const first = setup()
  first.scheduler.createFollowUp(first.input({ to: { kind: "lead" } }))
  const kept = first.saved.at(-1) as ScheduleData
  const second = setup(parseScheduleFile(JSON.stringify(kept)))
  second.messages.push(reply("w1:p1", START + 30 * MIN, digest("done")))
  second.clock.now = START + 2 * 60 * MIN
  await second.scheduler.tick()
  expect(second.toLead).toHaveLength(1)
  expect(second.toLead[0]).toContain("Ana finished, success")
  expect(second.toLead[0]).toContain("Review Ana's PR.")
})

test("it fires once: saved as done before the send, and never again on later ticks or after a restart", async () => {
  const t = setup()
  t.scheduler.createFollowUp(t.input())
  t.messages.push(reply("w1:p1", START + MIN, digest("done")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  await t.scheduler.tick()
  t.clock.now += MIN
  await t.scheduler.tick()
  expect(t.toAgent).toHaveLength(1)
  expect(t.events.filter((one) => one !== "save:waiting")).toEqual(["save:sent", "agent"])
  const restarted = setup(parseScheduleFile(JSON.stringify(t.saved.at(-1))))
  restarted.messages.push(...t.messages)
  restarted.clock.now = t.clock.now
  await restarted.scheduler.tick()
  expect(restarted.toAgent).toEqual([])
  expect(restarted.toLead).toEqual([])
})

test("when success and the agent failed: dropped, nothing sent", async () => {
  const t = setup()
  t.scheduler.createFollowUp(t.input({ when: "success" }))
  t.messages.push(reply("w1:p1", START + MIN, digest("failed")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  expect(t.toAgent).toEqual([])
  expect(t.toLead).toEqual([])
  const one = t.scheduler.view().followUps[0]
  expect(one?.result).toBe("dropped")
  expect(one?.finishedAt).toBeDefined()
  expect(followUpState(one as NonNullable<typeof one>)).toBe("dropped, other outcome")
})

test("an agent that can't be messaged: marked not sent and the lead is told once", async () => {
  const t = setup(null, { agent: { ok: false, reason: "Bob is gone. Not sent." } })
  t.scheduler.createFollowUp(t.input())
  t.messages.push(reply("w1:p1", START + MIN, digest("done")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.scheduler.view().followUps[0]?.result).toBe("failed")
  expect(t.toAgent).toHaveLength(1)
  expect(t.toLead).toHaveLength(1)
  expect(t.toLead[0]).toContain("Bob is gone")
})

test("waiting more than 7 days: dropped and the lead told", async () => {
  const t = setup()
  t.scheduler.createFollowUp(t.input())
  t.clock.now = START + FOLLOW_UP_MAX_WAIT_MS + MIN
  await t.scheduler.tick()
  expect(t.scheduler.view().followUps[0]?.result).toBe("expired")
  expect(t.toAgent).toEqual([])
  expect(t.toLead).toHaveLength(1)
  expect(t.toLead[0]).toContain("7 days")
  await t.scheduler.tick()
  expect(t.toLead).toHaveLength(1)
})

test("a finished follow-up is removed 7 days later", async () => {
  const t = setup()
  t.scheduler.createFollowUp(t.input({ to: { kind: "lead" } }))
  t.messages.push(reply("w1:p1", START + MIN, digest("done")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  expect(t.scheduler.view().followUps).toHaveLength(1)
  t.clock.now += 8 * 24 * 60 * MIN
  await t.scheduler.tick()
  expect(t.scheduler.view().followUps).toEqual([])
})

test("at most 10 waiting; finished ones don't count; cancel frees a place", async () => {
  const t = setup()
  for (let i = 0; i < MAX_FOLLOW_UPS; i += 1) expect(t.scheduler.createFollowUp(t.input()).ok).toBe(true)
  const over = t.scheduler.createFollowUp(t.input())
  expect(over.ok).toBe(false)
  const id = t.scheduler.view().followUps[0]?.id as string
  expect(t.scheduler.remove(id).ok).toBe(true)
  expect(t.scheduler.createFollowUp(t.input()).ok).toBe(true)
  // The scheduled-job slots are separate.
  expect(t.scheduler.create({ name: "A", message: "m", schedule: { type: "recurring", cron: "30 8 * * 1-5" } }, "lead").ok).toBe(true)
  t.messages.push(reply("w1:p1", START + MIN, digest("done")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  expect(t.scheduler.createFollowUp(t.input()).ok).toBe(true)
})

test("an old schedule.json without follow-ups still loads", () => {
  const data = parseScheduleFile(JSON.stringify({ version: 1, jobs: [], missed: [] }))
  expect(data).toEqual({ version: 1, jobs: [], missed: [], followUps: [] })
  expect(parseScheduleFile(JSON.stringify({ version: 1, jobs: [], missed: [], followUps: [{ id: "x" }, 5, null] }))?.followUps).toEqual([])
})

test("follow-ups are saved to schedule.json and read back", async () => {
  const dir = await tempDir("got6-followups-")
  dirs.push(dir)
  const store = await openSchedule(dir)
  const withRuns = createScheduler({ initial: store.initial, save: store.save, now: () => START, fire: async () => ({ ok: true }), followUps: { agentOutcome: () => null, runView: async () => null, sendToAgent: async () => ({ ok: true }) } })
  expect(withRuns.createFollowUp({ after: { kind: "run", repo: "own/repo", runId: "123" }, when: "failure", to: { kind: "lead" }, message: "Look." }).ok).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 50))
  const again = parseScheduleFile(await readFile(path.join(dir, SCHEDULE_FILE), "utf8"))
  expect(again?.followUps).toHaveLength(1)
  expect(again?.followUps[0]?.after).toEqual({ kind: "run", repo: "own/repo", runId: "123" })
})

// A fake gh: answers `gh run view` from a table of runs, like the real one.
function fakeGh(answer: () => { code: number; stdout: string }): { runner: GhRunner; calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    runner: async (args) => {
      calls.push(args)
      const one = answer()
      return { ...one, stderr: one.code === 0 ? "" : "boom", missing: false }
    },
  }
}

async function runCase(views: (RunView | null)[], when: FollowUpInput["when"] = "any") {
  const t = setup()
  const queue = [...views]
  const gh = fakeGh(() => {
    const next = queue.length > 1 ? queue.shift() : queue[0]
    return next ? { code: 0, stdout: JSON.stringify(next) } : { code: 1, stdout: "" }
  })
  const scheduler = createScheduler({
    initial: null,
    save: () => undefined,
    now: () => t.clock.now,
    fire: async ({ text }) => {
      t.toLead.push(text)
      return { ok: true }
    },
    followUps: {
      agentOutcome: () => null,
      runView: async (repo, runId) => {
        const answer = await gh.runner(runViewArgs(repo, runId))
        return answer.code === 0 ? parseRunView(answer.stdout) : null
      },
      sendToAgent: async () => ({ ok: true }),
    },
  })
  scheduler.createFollowUp({ after: { kind: "run", repo: "own/repo", runId: "123" }, when, to: { kind: "lead" }, message: "Run is over." })
  const tick = async (): Promise<void> => {
    t.clock.now += MIN
    await scheduler.tick()
  }
  return { t, tick, gh, scheduler }
}

const view = (status: string, conclusion: string, attempt = 1): RunView => ({ status, conclusion, attempt })

test("gh args only read, and the answer is parsed", () => {
  expect(ghReadsOnly(runViewArgs("own/repo", "123"))).toBe(true)
  expect(runViewArgs("own/repo", "123")).toEqual(["run", "view", "123", "--repo", "own/repo", "--json", "status,conclusion,attempt"])
  expect(parseRunView('{"status":"completed","conclusion":"success","attempt":2}')).toEqual(view("completed", "success", 2))
  expect(parseRunView("nope")).toBeNull()
  expect(parseRunView('{"status":"queued"}')).toBeNull()
  expect(checkRun("own/repo", 123)).toEqual({ repo: "own/repo", runId: "123" })
  expect(checkRun("own repo", "123")).toBeNull()
  expect(checkRun("own/repo", "12; rm")).toBeNull()
})

test("a run that succeeds sends once; in progress keeps waiting", async () => {
  const { t, tick, gh } = await runCase([view("in_progress", ""), view("queued", ""), view("completed", "success")])
  await tick()
  await tick()
  expect(t.toLead).toEqual([])
  await tick()
  await tick()
  expect(t.toLead).toEqual(["[Follow-up: run 123 in own/repo finished, success] Run is over."])
  expect(gh.calls.length).toBe(3)
  expect(gh.calls[0]).toEqual(["run", "view", "123", "--repo", "own/repo", "--json", "status,conclusion,attempt"])
})

test.each(["failure", "cancelled", "timed_out", "startup_failure", "action_required"])("a run concluded %s is a failure", async (conclusion) => {
  expect(runOutcome(view("completed", conclusion))).toBe("failure")
  const { t, tick } = await runCase([view("completed", conclusion)], "failure")
  await tick()
  expect(t.toLead).toHaveLength(1)
  expect(t.toLead[0]).toContain("failure")
})

test("a run that succeeded does not fire a failure follow-up", async () => {
  const { t, tick, scheduler } = await runCase([view("completed", "success")], "failure")
  await tick()
  expect(t.toLead).toEqual([])
  expect(scheduler.view().followUps[0]?.result).toBe("dropped")
})

test("a rerun restarts the wait instead of firing on the old attempt", async () => {
  const rerun = await runCase([view("in_progress", "", 1), view("in_progress", "", 2), view("completed", "success", 2)])
  await rerun.tick()
  await rerun.tick()
  expect(rerun.t.toLead).toEqual([])
  await rerun.tick()
  expect(rerun.t.toLead).toHaveLength(1)
  expect(rerun.t.toLead[0]).toContain("success")
})

test("a run can't be watched without gh", () => {
  const scheduler = createScheduler({ initial: null, save: () => undefined, now: () => START, fire: async () => ({ ok: true }), followUps: { agentOutcome: () => null, sendToAgent: async () => ({ ok: true }) } })
  expect(scheduler.createFollowUp({ after: { kind: "run", repo: "own/repo", runId: "1" }, when: "any", to: { kind: "lead" }, message: "m" }).ok).toBe(false)
})

test("a rerun seen already finished waits one check, then fires on the new attempt", async () => {
  const { t, tick } = await runCase([view("in_progress", "", 1), view("completed", "failure", 2)])
  await tick()
  await tick()
  expect(t.toLead).toEqual([])
  await tick()
  expect(t.toLead).toHaveLength(1)
  expect(t.toLead[0]).toContain("failure")
})

test("gh errors keep waiting and never fire", async () => {
  const { t, tick, scheduler } = await runCase([null])
  await tick()
  await tick()
  expect(t.toLead).toEqual([])
  expect(scheduler.view().followUps[0]?.finishedAt).toBeUndefined()
})

test("a run view that throws keeps waiting", async () => {
  const t = setup(null, { run: "throw" })
  t.scheduler.createFollowUp(t.input({ after: { kind: "run", repo: "own/repo", runId: "1" }, to: { kind: "lead" } }))
  t.clock.now += MIN
  await t.scheduler.tick()
  expect(t.toLead).toEqual([])
  expect(t.scheduler.view().followUps[0]?.finishedAt).toBeUndefined()
})

test("cancelling while gh is answering sends nothing", async () => {
  const t = setup()
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  const scheduler = createScheduler({
    initial: null,
    save: () => undefined,
    now: () => t.clock.now,
    fire: async ({ text }) => {
      t.toLead.push(text)
      return { ok: true }
    },
    followUps: {
      agentOutcome: () => null,
      runView: async () => {
        await gate
        return view("completed", "success")
      },
      sendToAgent: async () => ({ ok: true }),
    },
  })
  const made = scheduler.createFollowUp({ after: { kind: "run", repo: "own/repo", runId: "1" }, when: "any", to: { kind: "lead" }, message: "m" })
  const ticking = scheduler.tick()
  if (made.ok) scheduler.remove(made.followUp.id)
  release()
  await ticking
  expect(t.toLead).toEqual([])
})

test("the list line", () => {
  const agent = { kind: "agent" as const, ...ana }
  expect(followUpLine({ after: agent, when: "success", to: { kind: "agent", ...bob } })).toBe("After Ana finishes (success) → message Bob")
  expect(followUpLine({ after: agent, when: "any", to: { kind: "lead" } })).toBe("After Ana finishes → message lead")
  expect(followUpLine({ after: { kind: "run", repo: "owner/repo", runId: "123" }, when: "failure", to: { kind: "lead" } })).toBe("After run 123 in owner/repo fails → message lead")
  expect(followUpLine({ after: { kind: "run", repo: "owner/repo", runId: "123" }, when: "success", to: { kind: "agent", ...bob } })).toBe("After run 123 in owner/repo succeeds → message Bob")
})

test("the tool's arguments: agents named as Got6 knows them, runs checked", () => {
  const find = (agent: unknown): ReturnType<Parameters<typeof checkFollowUpArgs>[1]> => {
    const named = agent === "Ana" ? ana : agent === "Bob" ? bob : null
    if (named === null) return { ok: false, error: `No agent "${String(agent)}".` }
    return { ok: true, agent: { paneId: named.paneId, tabId: "t", workspaceId: named.workspaceId, name: named.name, agentType: "claude", status: "idle", sessionId: "s", cwd: "/x" }, space: named.space }
  }
  const ok = checkFollowUpArgs({ after: { agent: "Ana" }, when: "success", to: "Bob", message: " Review. " }, find)
  expect(ok).toEqual({ ok: true, input: { after: { kind: "agent", ...ana }, when: "success", to: { kind: "agent", ...bob }, message: "Review." } })
  expect(checkFollowUpArgs({ after: { repo: "own/repo", run: "55" }, to: "lead", message: "m" }, find)).toEqual({ ok: true, input: { after: { kind: "run", repo: "own/repo", runId: "55" }, when: "any", to: { kind: "lead" }, message: "m" } })
  expect(checkFollowUpArgs({ after: { agent: "Ana", repo: "own/repo", run: "5" }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { agent: "Zed" }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { agent: "Ana" }, to: "Zed", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { repo: "bad", run: "5" }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { agent: "Ana" }, when: "later", to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { agent: "Ana" }, to: "lead", message: "" }, find).ok).toBe(false)
})

test("a paused lead holds it: shown as held, sent once after the resume, never marked failed", async () => {
  const t = setup()
  expect(t.scheduler.createFollowUp(t.input()).ok).toBe(true)
  expect(t.scheduler.createFollowUp(t.input({ to: { kind: "lead" } })).ok).toBe(true)
  t.state.paused = true
  t.messages.push(reply("w1:p1", START + MIN, digest("done")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.toAgent).toEqual([])
  expect(t.toLead).toEqual([])
  const held = t.scheduler.view().followUps
  expect(held.map((one) => followUpState(one))).toEqual(["held: lead paused", "held: lead paused"])
  expect(t.saved.at(-1)?.followUps.every((one) => one.held === "lead_paused" && one.finishedAt === undefined)).toBe(true)
  t.state.paused = false
  t.clock.now = START + 3 * MIN
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.toAgent).toEqual([{ to: "Bob", text: "Review Ana's PR." }])
  expect(t.toLead).toHaveLength(1)
  expect(t.scheduler.view().followUps.map((one) => [one.result, one.held])).toEqual([["sent", undefined], ["sent", undefined]])
})

test("paused between the check and the send: back to waiting, held, then sent once", async () => {
  const t = setup(null, { agent: { ok: false, reason: LEAD_PAUSED_REASON } })
  expect(t.scheduler.createFollowUp(t.input()).ok).toBe(true)
  t.messages.push(reply("w1:p1", START + MIN, digest("failed")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  const one = t.scheduler.view().followUps[0]
  expect(one?.finishedAt).toBeUndefined()
  expect(one && followUpState(one)).toBe("held: lead paused")
  expect(t.toLead).toEqual([])
  t.state.agent = { ok: true }
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.toAgent).toHaveLength(2)
  expect(t.scheduler.view().followUps[0]?.result).toBe("sent")
})

test("held while paused still drops after 7 days", async () => {
  const t = setup()
  expect(t.scheduler.createFollowUp(t.input()).ok).toBe(true)
  t.state.paused = true
  t.messages.push(reply("w1:p1", START + MIN, digest("done")))
  t.clock.now = START + 2 * MIN
  await t.scheduler.tick()
  t.clock.now = START + FOLLOW_UP_MAX_WAIT_MS + MIN
  await t.scheduler.tick()
  expect(t.toAgent).toEqual([])
  expect(t.scheduler.view().followUps[0]?.result).toBe("expired")
  expect(t.toLead.at(-1)).toContain("7 days")
})

test("a held follow-up loads back as held", () => {
  const raw = { version: 1, jobs: [], missed: [], followUps: [{ id: "f1", after: { kind: "agent", ...ana }, when: "any", to: { kind: "lead" }, message: "Go.", createdAt: iso(START), held: "lead_paused" }] }
  expect(parseScheduleFile(JSON.stringify(raw))?.followUps[0]?.held).toBe("lead_paused")
})

const pr = (change: Partial<PrFacts> = {}): PrFacts => ({ number: 188, state: "open", draft: false, mergeable: "mergeable", review: "", checks: [{ name: "build", result: "running" }], notes: [], reviews: [], requested: [], ...change })
const prInput = (t: ReturnType<typeof setup>, events: ("merged" | "green" | "red" | "conflicting" | "comments" | "review")[], to: FollowUpInput["to"] = { kind: "lead" }) => t.input({ after: { kind: "pr", repo: "own/repo", pr: 188, events }, to })

test("a PR follow-up waits, then wakes the lead once with the coded line", async () => {
  const t = setup()
  expect(t.scheduler.createFollowUp(prInput(t, ["green", "red"])).ok).toBe(true)
  t.prRead.facts = pr()
  await t.scheduler.tick()
  expect(t.toLead).toEqual([])
  t.prRead.facts = pr({ checks: [{ name: "build", result: "pass" }] })
  t.clock.now += MIN
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.toLead).toEqual(["[Follow-up: ci: green #188 (1/1 checks)] Review Ana's PR."])
  expect(t.scheduler.view().followUps[0]?.result).toBe("sent")
})

test("a PR follow-up to an agent sends its own message once", async () => {
  const t = setup()
  t.scheduler.createFollowUp(prInput(t, ["merged"], { kind: "agent", ...bob }))
  t.prRead.facts = pr({ state: "merged" })
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.toAgent).toEqual([{ to: "Bob", text: "Review Ana's PR." }])
})

test("a new comment wakes the lead once, not for comments from before the follow-up, never twice", async () => {
  const t = setup()
  t.prRead.facts = pr({ notes: [{ who: "old", text: "before", at: START - MIN }] })
  t.scheduler.createFollowUp(prInput(t, ["comments"]))
  await t.scheduler.tick()
  expect(t.toLead).toEqual([])
  t.prRead.facts = pr({ notes: [{ who: "old", text: "before", at: START - MIN }, { who: "george", text: "Can we rename this?\nmore", at: START + 2 * MIN }, { who: "george", text: "Also this", at: START + 3 * MIN }] })
  t.clock.now += 5 * MIN
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.toLead).toEqual(['[Follow-up: pr: 2 new comments #188 (george: "Also this")] Review Ana\'s PR.'])
  // a restart does not send it again
  const restarted = setup(parseScheduleFile(JSON.stringify(t.saved.at(-1))), {}, { facts: t.prRead.facts })
  restarted.clock.now = t.clock.now
  await restarted.scheduler.tick()
  expect(restarted.toLead).toEqual([])
})

test("a review request that was there at the first look is old; a new one wakes the lead", async () => {
  const t = setup()
  t.prRead.facts = pr({ requested: ["bob"] })
  t.scheduler.createFollowUp(prInput(t, ["review"]))
  await t.scheduler.tick()
  expect(t.scheduler.view().followUps[0]?.requested).toEqual(["bob"])
  expect(t.toLead).toEqual([])
  t.prRead.facts = pr({ requested: ["bob", "george"] })
  await t.scheduler.tick()
  expect(t.toLead).toEqual(["[Follow-up: pr: review requested #188 from george] Review Ana's PR."])
})

test("changes requested wakes the lead; the baseline survives a restart", async () => {
  const t = setup()
  t.prRead.facts = pr({ requested: ["bob"] })
  t.scheduler.createFollowUp(prInput(t, ["review"]))
  await t.scheduler.tick()
  const restarted = setup(parseScheduleFile(JSON.stringify(t.saved.at(-1))), {}, { facts: pr({ requested: ["bob"], reviews: [{ who: "george", state: "changes_requested", at: START + MIN }] }) })
  restarted.clock.now = START + 2 * MIN
  await restarted.scheduler.tick()
  expect(restarted.toLead).toEqual(["[Follow-up: pr: changes requested #188 by george] Review Ana's PR."])
})

test("gh failing keeps a PR follow-up waiting", async () => {
  const t = setup()
  t.scheduler.createFollowUp(prInput(t, ["merged"]))
  t.prRead.facts = null
  await t.scheduler.tick()
  expect(t.toLead).toEqual([])
  expect(t.scheduler.view().followUps[0]?.finishedAt).toBeUndefined()
})

test("a timer fires after its minutes, once; a PR can't be watched without gh", async () => {
  const t = setup()
  expect(t.scheduler.createFollowUp(t.input({ after: { kind: "timer", minutes: 20 }, to: { kind: "lead" } })).ok).toBe(true)
  t.clock.now += 19 * MIN
  await t.scheduler.tick()
  expect(t.toLead).toEqual([])
  t.clock.now += 2 * MIN
  await t.scheduler.tick()
  await t.scheduler.tick()
  expect(t.toLead).toEqual(["[Follow-up: 20 min passed] Review Ana's PR."])
  const bare = createScheduler({ initial: null, save: () => undefined, now: () => START, fire: async () => ({ ok: true }), followUps: { agentOutcome: () => null, sendToAgent: async () => ({ ok: true }) } })
  expect(bare.createFollowUp({ after: { kind: "pr", repo: "own/repo", pr: 1, events: ["merged"] }, when: "any", to: { kind: "lead" }, message: "m" }).ok).toBe(false)
})

test("a paused lead holds a PR follow-up like the others", async () => {
  const t = setup()
  t.scheduler.createFollowUp(prInput(t, ["merged"]))
  t.state.paused = true
  t.prRead.facts = pr({ state: "merged" })
  await t.scheduler.tick()
  expect(t.toLead).toEqual([])
  expect(t.scheduler.view().followUps[0]?.held).toBe("lead_paused")
  t.state.paused = false
  await t.scheduler.tick()
  expect(t.toLead).toEqual(["[Follow-up: pr: merged #188] Review Ana's PR."])
})

test("the arguments for a PR or a timer, and the page's line", () => {
  const find = (): ReturnType<Parameters<typeof checkFollowUpArgs>[1]> => ({ ok: false, error: "no" })
  const ok = checkFollowUpArgs({ after: { pr: "own/repo#188", until: ["comments", "review"] }, when: "failure", to: "lead", message: "m" }, find)
  expect(ok).toEqual({ ok: true, input: { after: { kind: "pr", repo: "own/repo", pr: 188, events: ["comments", "review"] }, when: "any", to: { kind: "lead" }, message: "m" } })
  expect(checkFollowUpArgs({ after: { pr: 188, repo: "own/repo", until: "merged" }, to: "lead", message: "m" }, find).ok).toBe(true)
  expect(checkFollowUpArgs({ after: { pr: 188, until: "merged" }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { pr: "own/repo#1", until: "nope" }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { pr: "own/repo#1", agent: "Ana" }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { minutes: 15 }, to: "lead", message: "m" }, find)).toEqual({ ok: true, input: { after: { kind: "timer", minutes: 15 }, when: "any", to: { kind: "lead" }, message: "m" } })
  expect(checkFollowUpArgs({ after: { minutes: 0 }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(checkFollowUpArgs({ after: { minutes: 5, pr: "own/repo#1" }, to: "lead", message: "m" }, find).ok).toBe(false)
  expect(followUpLine({ after: { kind: "pr", repo: "own/repo", pr: 188, events: ["comments", "review"] }, when: "any", to: { kind: "lead" } })).toBe("When PR #188 in own/repo gets a new comment or review text or is reviewed or a review is requested → message lead")
  expect(followUpLine({ after: { kind: "timer", minutes: 20 }, when: "any", to: { kind: "lead" } })).toBe("After 20 min → message lead")
})

test("PR and timer follow-ups are saved and read back; a damaged one is dropped", () => {
  const good = { id: "a", createdAt: iso(START), when: "any", to: { kind: "lead" }, message: "m", after: { kind: "pr", repo: "own/repo", pr: 5, events: ["review"] }, requested: ["bob"] }
  const parsed = parseScheduleFile(JSON.stringify({ version: 1, jobs: [], missed: [], followUps: [good, { ...good, id: "b", after: { kind: "timer", minutes: 9 } }, { ...good, id: "c", after: { kind: "pr", repo: "bad", pr: 5, events: ["review"] } }, { ...good, id: "d", after: { kind: "timer", minutes: 0 } }, { ...good, id: "e", after: { kind: "pr", repo: "own/repo", pr: 5, events: ["nope"] } }] }))
  expect(parsed?.followUps.map((one) => one.id)).toEqual(["a", "b"])
  expect(parsed?.followUps[0]?.requested).toEqual(["bob"])
})

test("the chat's line is the short part; the lead's text keeps everything", () => {
  const pr = { after: { kind: "pr" as const, repo: "own/repo", pr: 212, events: ["red" as const] }, to: { kind: "lead" as const }, message: "If merged: tell the owner." }
  expect(followUpNotice(pr, "failure", "ci: red #212 (52/55 checks; failing: Review (a), build)")).toEqual({
    text: "[Follow-up: ci: red #212 (52/55 checks; failing: Review (a), build)] If merged: tell the owner.",
    line: "Follow-up: ci: red #212 (52/55 checks)",
  })
  expect(followUpNotice({ ...pr, after: { kind: "timer", minutes: 20 } }, "success").line).toBe("Follow-up: 20 min passed")
  expect(followUpNotice({ ...pr, after: { kind: "run", repo: "own/repo", runId: "123" } }, "success").line).toBe("Follow-up: run 123 in own/repo finished, success")
  const dropped = followUpDroppedNotice(pr, "It waited more than 7 days.")
  expect(dropped.line).toMatch(/^Follow-up dropped: When PR #212/)
  expect(dropped.text).toBe(`[${dropped.line}] It waited more than 7 days. Nothing was sent.`)
})
