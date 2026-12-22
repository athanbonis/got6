import { expect, test } from "vitest"
import { defaultLayers, withAsks, chooseLayers, MAX_LAYERS, MIN_LAYERS, overallState, settled, shellSummary, spaceActivities, type SpaceActivity } from "../../web/src/shell/shellLayers.js"

const space = (id: string, agents: number, working: number, needs = false): SpaceActivity => ({ id, name: id, agents, working, needs })

test("up to eight projects each get a layer, in their own order", () => {
  const layers = chooseLayers([space("harbor", 2, 1), space("quarry", 1, 0), space("atlas", 3, 3)])
  expect(layers.filter((l) => l.label !== null).map((l) => l.id)).toEqual(["harbor", "quarry", "atlas"])
  expect(layers.some((l) => l.id === "more")).toBe(false)
})

test("beyond eight, the most active keep layers and the rest merge into one quiet layer", () => {
  const spaces = Array.from({ length: 11 }, (_, i) => space(`s${i}`, 1, 0))
  spaces[9] = space("s9", 3, 3)
  spaces[10] = space("s10", 1, 0, true)
  const layers = chooseLayers(spaces)
  const named = layers.filter((l) => l.label !== null)
  expect(named).toHaveLength(MAX_LAYERS + 1)
  expect(named.map((l) => l.id)).toContain("s9")
  expect(named.map((l) => l.id)).toContain("s10")
  const more = layers.at(-1)
  expect(more).toMatchObject({ id: "more", label: "3 more", faint: true, busy: 0, hot: false })
})

test("the kept layers stay in their own order, not in rank order", () => {
  const spaces = Array.from({ length: 9 }, (_, i) => space(`s${i}`, 1, i === 8 ? 1 : 0))
  const ids = chooseLayers(spaces).map((l) => l.id)
  expect(ids.indexOf("s8")).toBe(7)
  expect(ids.at(-1)).toBe("more")
})

test("a needs-you project is hot and says what waits", () => {
  const [layer] = chooseLayers([{ ...space("fieldnotes", 1, 0, true), ask: "Decision" }])
  expect(layer).toMatchObject({ hot: true, sub: "decision waits" })
})

test("few projects get quiet unnamed layers up to the minimum", () => {
  expect(chooseLayers([])).toHaveLength(MIN_LAYERS)
  expect(chooseLayers([]).every((l) => l.label === null)).toBe(true)
})

test("overall state and summary", () => {
  expect(overallState([space("a", 1, 0)])).toBe("idle")
  expect(overallState([space("a", 1, 1)])).toBe("working")
  expect(overallState([space("a", 1, 1), space("b", 1, 0, true)])).toBe("needs")
  expect(shellSummary([space("a", 2, 2), space("b", 1, 0)])).toBe("2 agents working across 2 projects")
  expect(shellSummary([space("a", 1, 0, true)])).toBe("1 project needs you")
  expect(shellSummary([space("a", 1, 0)])).toBe("1 project · all quiet")
})

test("only working that ends reads as finished", () => {
  expect(settled("working", "idle")).toBe(true)
  expect(settled("idle", "idle")).toBe(false)
  expect(settled("needs", "idle")).toBe(false)
})

test("activities count each project's live agents, working from the shared count", () => {
  const lines = [{ id: "w1", name: "harbor", tone: "ok" as const, state: "Working" }, { id: "w2", name: "quarry", tone: "needs" as const, state: "Permission" }]
  const agents = [
    { workspaceId: "w1", status: "working", gone: false },
    { workspaceId: "w1", status: "idle", gone: false },
    { workspaceId: "w1", status: "working", gone: true },
    { workspaceId: "w2", status: "idle", gone: false },
  ]
  expect(spaceActivities(lines, agents, new Map([["w1", 1]]))).toEqual([
    { id: "w1", name: "harbor", agents: 2, working: 1, needs: false, ask: undefined },
    { id: "w2", name: "quarry", agents: 1, working: 0, needs: true, ask: "Permission" },
  ])
})

test("an Allow/Deny on the lead's own pane turns the shell orange, as in the Projects header", () => {
  const quiet = [space("harbor", 2, 1), space("quarry", 1, 0)]
  expect(overallState(quiet)).toBe("working")
  expect(overallState(quiet, 1)).toBe("needs")
  expect(shellSummary(quiet, 1)).toBe("1 ask waits for you")
  expect(shellSummary([space("harbor", 1, 0, true)], 2)).toBe("1 project needs you")
})

test("a blocked agent makes its project need the owner; a blocked lead does not mark a project", () => {
  const lines = [{ id: "w1", name: "harbor", tone: "ok" as const, state: "Working" }]
  const blocked = [{ workspaceId: "w1", gone: false, status: "blocked" }]
  expect(spaceActivities(lines, blocked, new Map())[0]).toMatchObject({ needs: true, ask: "Permission" })
  expect(chooseLayers(spaceActivities(lines, blocked, new Map()))[0].hot).toBe(true)
  const lead = [{ workspaceId: "w1", gone: false, status: "blocked", deskLead: true }]
  expect(spaceActivities(lines, lead, new Map())[0].needs).toBe(false)
  expect(spaceActivities(lines, [{ ...blocked[0], gone: true }], new Map())[0].needs).toBe(false)
})

test("an ask no project layer shows turns the whole shell orange; a hot layer keeps it to that layer", () => {
  const quiet = chooseLayers([space("harbor", 2, 1)])
  expect(withAsks(quiet, 0)).toBe(quiet)
  expect(withAsks(quiet, 1).every((layer) => layer.hot)).toBe(true)
  const hot = chooseLayers([space("harbor", 2, 1), space("quarry", 1, 0, true)])
  expect(withAsks(hot, 1).map((layer) => layer.hot)).toEqual(hot.map((layer) => layer.hot))
})

test("a layer is working when its project has working agents and nothing waits", () => {
  const [busy, idle, empty] = chooseLayers([space("a", 2, 1), space("b", 2, 0), space("c", 0, 0)])
  expect(busy.working).toBe(true)
  expect(idle.working).toBe(false)
  expect(empty.working).toBe(false)
})

test("hot wins: a project that works and waits is orange, not tinted", () => {
  const [layer] = chooseLayers([space("a", 2, 2, true)])
  expect(layer).toMatchObject({ hot: true, working: false })
  expect(withAsks(chooseLayers([space("a", 2, 2)]), 1).some((l) => l.working)).toBe(false)
})

test("quiet fillers and the more layer are never tinted", () => {
  const spaces = Array.from({ length: 11 }, (_, i) => space(`s${i}`, 1, 1))
  expect(chooseLayers(spaces).filter((l) => l.faint).every((l) => !l.working)).toBe(true)
  expect(chooseLayers([]).some((l) => l.working)).toBe(false)
})

test("the placeholder stack tints its busy layers while working and none when idle", () => {
  expect(defaultLayers("idle").some((l) => l.working)).toBe(false)
  expect(defaultLayers("working").some((l) => l.working && l.hot)).toBe(false)
  expect(defaultLayers("working").filter((l) => l.working)).not.toHaveLength(0)
})
