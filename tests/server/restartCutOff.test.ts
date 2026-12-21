import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { RunFresh } from "../../src/server/engine/freshGuard.js"
import { continueText, createCutOff, CUT_OFF_GONE_MS, cutOffNotice, openCutOff, parseCutOff, tellCutOff, type CutOffEntry } from "../../src/server/restart/cutOff.js"
import { sampleSnapshot } from "./fakes.js"
import { tempDir } from "./tempDir.js"

const alpha: CutOffEntry = { paneId: "w1:p1", name: "alpha", helpers: 2 }
const beta: CutOffEntry = { paneId: "w1:p2", name: "beta", helpers: 0 }

function harness(left: CutOffEntry[], snap: EngineSnapshot = sampleSnapshot(), refuse: string | null = null) {
  const saved: string[] = []
  const cutOff = createCutOff(async (text) => void saved.push(text), left)
  const sent: [string, string][] = []
  let clock = 0
  const run: RunFresh = async (change) => ({ ok: true, value: await change(structuredClone(snap)) })
  const tell = (): ReturnType<typeof tellCutOff> =>
    tellCutOff({
      cutOff,
      run,
      takesMessage: (agent) => agent.status === "idle",
      send: async (agent, text) => {
        if (refuse !== null) return { ok: false, status: 422, error: refuse }
        sent.push([agent.name, text])
        return { ok: true }
      },
      startedAt: 0,
      now: () => clock,
    })
  return { cutOff, saved, sent, tell, pass: (ms: number) => void (clock += ms) }
}

test("the busy set is saved when it changes, with those not told yet", async () => {
  const h = harness([beta])
  await h.cutOff.record([])
  // Nothing changed: the file already says beta.
  expect(h.saved).toEqual([])
  await h.cutOff.record([alpha])
  expect(parseCutOff(h.saved.at(-1) ?? null)).toEqual([alpha, beta])
  await h.cutOff.record([alpha])
  expect(h.saved).toHaveLength(1)
  expect(await h.cutOff.take("w1:p2")).toBe(true)
  expect(await h.cutOff.take("w1:p2")).toBe(false)
  expect(parseCutOff(h.saved.at(-1) ?? null)).toEqual([alpha])
  expect([...h.cutOff.paneIds()]).toEqual(["w1:p2"])
})

test("each cut-off agent is told once, when it takes messages", async () => {
  const h = harness([alpha, beta])
  expect(await h.tell()).toEqual({ told: 1, notTold: [] })
  expect(await h.tell()).toEqual({ told: 0, notTold: [] })
  expect(h.sent).toEqual([["alpha", continueText(2)]])
  // beta is working: it waits.
  expect(h.cutOff.left()).toEqual([beta])
})

test("another agent on the pane is never told; a missing one is dropped after a while", async () => {
  const h = harness([{ paneId: "w1:p1", name: "someone else", helpers: 0 }, { paneId: "w1:p9", name: "zeta", helpers: 0 }])
  expect((await h.tell()).notTold).toEqual([{ name: "someone else", reason: "ended" }])
  expect(h.cutOff.left().map((one) => one.name)).toEqual(["zeta"])
  h.pass(CUT_OFF_GONE_MS)
  expect((await h.tell()).notTold).toEqual([{ name: "zeta", reason: "ended" }])
  expect(h.cutOff.left()).toEqual([])
  expect(h.sent).toEqual([])
})

test("a continue refused outright is named with its reason, never dropped silently or tried again", async () => {
  const h = harness([alpha], sampleSnapshot(), "unsupported_agent")
  expect(await h.tell()).toEqual({ told: 0, notTold: [{ name: "alpha", reason: "unsupported_agent" }] })
  expect(await h.tell()).toEqual({ told: 0, notTold: [] })
  expect(cutOffNotice([alpha], [{ name: "alpha", reason: "unsupported_agent" }])).toBe("Got6 restarted while these were working: @alpha (2 helpers). Each is told once to check and continue. not told: alpha (unsupported_agent).")
})

test("the last run's list is read at open", async () => {
  const dir = await tempDir("got6-cutoff-")
  const first = await openCutOff(dir)
  await first.record([alpha])
  const second = await openCutOff(dir)
  expect(second.left()).toEqual([alpha])
})

test("texts name the agents and their helpers", () => {
  expect(continueText(0)).toContain("Check where your work stands")
  expect(continueText(1)).toContain("Your helper stopped too.")
  expect(cutOffNotice([alpha, beta])).toContain("@alpha (2 helpers), @beta")
})
