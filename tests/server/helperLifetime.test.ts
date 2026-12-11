import { expect, test } from "vitest"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { newRunState, stepRun, type RunInput, type RunOutput } from "../../src/server/engine/headless.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"

const MIN = 60 * 1000

function run(inputs: RunInput[]) {
  let state = newRunState()
  const out: RunOutput[] = []
  for (const input of inputs) {
    const next = stepRun(state, input)
    state = next.state
    out.push(...next.out)
  }
  return { state, out }
}

test("a turn's end ends a foreground helper but not a background one; the type is passed on", () => {
  const { out, state } = run([
    { kind: "helperStart", helperId: "f", toolUseId: "c1", name: "Find x", background: false, type: "Explore" },
    { kind: "helperStart", helperId: "b", toolUseId: "c2", name: "Watch y", background: true },
    { kind: "turnEnd", replyId: "r1", sessionId: "s1", ok: true, text: "Done.", denied: [], costUsd: 0, contextWindows: {} },
  ])
  expect(out).toContainEqual({ kind: "helper", helperId: "f", name: "Find x", running: true, type: "Explore" })
  expect(out).toContainEqual({ kind: "helper", helperId: "f", name: "", running: false })
  expect(out).not.toContainEqual({ kind: "helper", helperId: "b", name: "", running: false })
  expect([...state.helpers.keys()]).toEqual(["b"])
})

test("the run's exit ends every helper, background ones too", () => {
  const { out } = run([{ kind: "helperStart", helperId: "b", toolUseId: null, name: "Watch y", background: true }, { kind: "exited" }])
  expect(out).toContainEqual({ kind: "helper", helperId: "b", name: "", running: false })
})

test("any event from the run keeps its helpers alive; a quiet run's helpers go after 15 minutes", () => {
  const events = createMemoryEngineEvents()
  const tracker = createSubagentTracker()
  let now = 0
  trackEngineHelpers(events, tracker, () => now)
  events.push({ kind: "helper", paneId: "p1", sessionId: "s1", helperId: "a", name: "Find x", running: true, type: "Explore" })
  events.push({ kind: "helper", paneId: "p2", sessionId: "s2", helperId: "b", name: "Find y", running: true })
  now = 10 * MIN
  events.push({ kind: "status", paneId: "p1", status: "working" })
  now = 20 * MIN
  expect(tracker.details("p1", "s1", now)).toEqual([{ id: "a", type: "Explore" }])
  expect(tracker.details("p2", "s2", now)).toEqual([])
})
