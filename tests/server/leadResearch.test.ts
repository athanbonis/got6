import path from "node:path"
import { describe, expect, it } from "vitest"
import { DEFAULT_BUDGET, tokensPerUsd } from "../../src/shared/research.js"
import { priceOfAlias } from "../../src/shared/prices.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { StartAgentInput } from "../../src/server/lead/leadAgents.js"
import { createLeadResearch, researcherHeld } from "../../src/server/lead/leadResearch.js"
import { memoryStore, type ResearchData } from "../../src/server/lead/researchStore.js"
import type { SendTaskInput } from "../../src/server/lead/leadTasks.js"

// Made-up spaces and agents; no real engine.
const SNAP = {
  spaces: [{ id: "w1", label: "shop" }],
  agents: [{ paneId: "p-res", name: "researcher-1", cwd: "/work/shop", workspaceId: "w1" }],
} as unknown as EngineSnapshot

// Where the notes are, with this system's slashes.
const NOTES = path.join("/work/shop", "research/add-saved-carts.md")

function setup(options: { preset?: string; armed?: boolean; login?: boolean; notes?: string | null } = {}) {
  let snap = SNAP
  const initial: ResearchData = { armed: options.armed ? { ...DEFAULT_BUDGET, model: "sonnet" } : null, budget: { ...DEFAULT_BUDGET }, runs: [] }
  const store = memoryStore(initial)
  const starts: StartAgentInput[] = []
  const sends: SendTaskInput[] = []
  const stops: string[] = []
  let clock = 1_000_000
  const research = createLeadResearch({
    store,
    start: async (input) => {
      starts.push(input)
      return starts.length === 1 && input.role === "quiet" ? { ok: true, text: "started", started: { paneId: "p-res", name: "researcher-1" } } : { ok: true, text: "started", started: { paneId: `p-${starts.length}`, name: input.name ?? "builder" } }
    },
    sendTask: async (input) => {
      sends.push(input)
      return { ok: true, text: "sent" }
    },
    current: () => snap,
    setting: (_space, budget) => (options.preset === "deep" ? { mode: "on", budget: { usd: 2, minutes: 20, model: budget.model } } : options.preset === "thrifty" ? { mode: "off", budget } : { mode: "suggest", budget }),
    place: () => ({ kind: "claude", provider: options.login ? null : "api" }),
    models: () => [
      { id: "sonnet", label: "Sonnet 5.6" },
      { id: "haiku", label: "Haiku 5.5" },
    ],
    stop: async (agent) => {
      stops.push(agent.paneId)
      return true
    },
    readNotes: async () => (options.notes === undefined ? "- found: keep carts 30 days" : options.notes),
    now: () => clock,
  })
  const tick = (ms: number) => {
    clock += ms
  }
  // The research agent ends, as when the owner ends it.
  const gone = () => {
    snap = { ...SNAP, agents: [] }
  }
  return { research, store, starts, sends, stops, tick, gone }
}

const feature: StartAgentInput = { space: "shop", task: "Add saved carts", name: "web-builder", kind: null, newFeature: true }
const settle = () => new Promise((done) => setTimeout(done, 5))

describe("leadResearch", () => {
  it("starts straight away for a small fix, and in Thrifty", async () => {
    const small = setup()
    await small.research.start({ ...feature, newFeature: false }, SNAP)
    expect(small.starts).toHaveLength(1)
    expect(small.starts[0]?.task).toBe("Add saved carts")
    const thrifty = setup({ preset: "thrifty" })
    await thrifty.research.start(feature, SNAP)
    expect(thrifty.starts[0]?.task).toBe("Add saved carts")
    expect(thrifty.store.data().runs).toHaveLength(0)
  })

  it("asks in Standard; Build now starts the builder once without notes", async () => {
    const { research, store, starts } = setup()
    const result = await research.start(feature, SNAP)
    expect(result.ok && result.text).toContain("Research first?")
    expect(starts).toHaveLength(0)
    const id = store.data().runs[0]?.id ?? ""
    expect(await research.choose(id, "build")).toEqual({ ok: true })
    expect(await research.choose(id, "build")).toEqual({ ok: false, error: "changed" })
    expect(starts).toHaveLength(1)
    expect(starts[0]?.task).toBe("Add saved carts")
    expect(store.data().runs[0]?.phase).toBe("skipped")
  })

  it("the owner's switch runs research on the cheap model and is used up", async () => {
    const { research, store, starts } = setup({ preset: "thrifty", armed: true })
    await research.start({ ...feature, newFeature: false }, SNAP)
    expect(starts).toHaveLength(1)
    expect(starts[0]).toMatchObject({ role: "quiet", model: "sonnet" })
    expect(starts[0]?.task).toContain("research/add-saved-carts.md")
    expect(store.data().armed).toBeNull()
    expect(store.data().runs[0]?.phase).toBe("researching")
  })

  it("its turn ending hands the notes to the builder", async () => {
    const { research, store, starts, stops } = setup({ preset: "deep" })
    await research.start(feature, SNAP)
    research.event({ kind: "usage", paneId: "p-res", sessionId: null, modelId: "claude-sonnet-5-6", context: {} as never, costUsd: 0.4 })
    await settle()
    expect(stops).toHaveLength(0)
    expect(starts).toHaveLength(2)
    expect(starts[1]).toMatchObject({ name: "web-builder" })
    expect(starts[1]?.task).toContain("- found: keep carts 30 days")
    expect(starts[1]?.task).toContain(NOTES)
    expect(starts[1]?.task).not.toContain("partial")
    expect(store.data().runs[0]).toMatchObject({ phase: "building", end: "done", spent: { usd: 0.4 } })
  })

  it("over the cap mid-turn: stops it and starts the builder on the partial notes, once", async () => {
    const { research, store, starts, stops } = setup({ preset: "deep" })
    await research.start(feature, SNAP)
    research.event({ kind: "contextLive", paneId: "p-res", sessionId: null, tokens: 20_000, windowSize: 200_000, compactAt: 180_000 })
    // A big jump in context: well over the $2 cap.
    research.event({ kind: "contextLive", paneId: "p-res", sessionId: null, tokens: 1_500_000, windowSize: 2_000_000, compactAt: 1_800_000 })
    research.event({ kind: "contextLive", paneId: "p-res", sessionId: null, tokens: 1_600_000, windowSize: 2_000_000, compactAt: 1_800_000 })
    await settle()
    expect(stops).toEqual(["p-res"])
    expect(starts).toHaveLength(2)
    expect(starts[1]?.task).toContain("partial")
    expect(store.data().runs[0]).toMatchObject({ phase: "building", end: "cap" })
    research.tick()
    await settle()
    expect(starts).toHaveLength(2)
  })

  it("on a login the cap counts tokens", async () => {
    const { research, store, stops } = setup({ preset: "deep", login: true })
    await research.start(feature, SNAP)
    const cap = 2 * (tokensPerUsd(priceOfAlias("sonnet")) ?? 0)
    research.event({ kind: "contextLive", paneId: "p-res", sessionId: null, tokens: 1000, windowSize: 200_000, compactAt: 180_000 })
    research.event({ kind: "contextLive", paneId: "p-res", sessionId: null, tokens: 1000 + Math.ceil(cap), windowSize: 9e9, compactAt: 9e9 })
    await settle()
    expect(stops).toEqual(["p-res"])
    expect(store.data().runs[0]?.end).toBe("cap")
  })

  it("stops at the time limit on a poll", async () => {
    const { research, store, stops, tick } = setup({ preset: "deep" })
    await research.start(feature, SNAP)
    tick(20 * 60_000)
    research.tick()
    await settle()
    expect(stops).toEqual(["p-res"])
    expect(store.data().runs[0]?.end).toBe("time")
  })

  it("$1 more raises the cap, tells the researcher, and the builder hears when it ends", async () => {
    const { research, store, sends, tick } = setup({ preset: "deep" })
    await research.start(feature, SNAP)
    tick(20 * 60_000)
    research.tick()
    await settle()
    const id = store.data().runs[0]?.id ?? ""
    expect(await research.more(id)).toEqual({ ok: true })
    expect(store.data().runs[0]).toMatchObject({ capUsd: 3, more: true })
    expect(sends[0]).toMatchObject({ agent: "p-res", followUp: true })
    research.event({ kind: "usage", paneId: "p-res", sessionId: null, modelId: null, context: {} as never, costUsd: 0.5 })
    await settle()
    expect(store.data().runs[0]).toMatchObject({ more: false, end: "done" })
    expect(sends[1]?.agent).toBe("p-2")
    expect(sends[1]?.text).toContain(NOTES)
  })
})

describe("the research agent and the agent limit", () => {
  it("holds it until the builder has the notes", async () => {
    const run = { phase: "researching" as const, more: false }
    expect(researcherHeld(run)).toBe(true)
    expect(researcherHeld({ ...run, phase: "building" })).toBe(false)
    expect(researcherHeld({ ...run, phase: "building", more: true })).toBe(true)

    const { research } = setup({ preset: "deep" })
    await research.start(feature, SNAP)
    expect(research.holds("p-res")).toBe(true)
    expect(research.holds("p-other")).toBe(false)
    research.event({ kind: "usage", paneId: "p-res", sessionId: null, modelId: "claude-sonnet-5-6", context: {} as never, costUsd: 0.4 })
    await settle()
    expect(research.holds("p-res")).toBe(false)
  })

  it("\"$1 more\" after it is gone starts a new one once, on the notes", async () => {
    const { research, store, starts, sends, tick, gone } = setup({ preset: "deep" })
    await research.start(feature, SNAP)
    tick(20 * 60_000)
    research.tick()
    await settle()
    gone()
    const id = store.data().runs[0]?.id ?? ""
    const both = await Promise.all([research.more(id), research.more(id)])
    expect(both.filter((result) => result.ok)).toHaveLength(1)
    expect(starts).toHaveLength(3)
    expect(starts[2]).toMatchObject({ role: "quiet", model: "sonnet" })
    expect(starts[2]?.task).toContain("research/add-saved-carts.md")
    expect(starts[2]?.task).toContain("- found: keep carts 30 days")
    expect(sends).toHaveLength(0)
    expect(store.data().runs[0]?.researcher?.paneId).toBe("p-3")
    expect(research.holds("p-3")).toBe(true)
  })
})
