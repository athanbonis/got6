import { expect, test } from "vitest"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { MAX_LIVE_UPDATE, shortUpdate, trackLeadUpdates } from "../../src/server/lead/leadUpdates.js"

test("only the lead's update is kept, the latest one, as one short line; (quiet) and the turn's end clear it", () => {
  const events = createMemoryEngineEvents()
  let lead: string | null = "lead"
  const updates = trackLeadUpdates(events, () => lead)
  events.push({ kind: "update", paneId: "lead", text: "Looking at\n  the PR." })
  events.push({ kind: "update", paneId: "agent", text: "Agent text." })
  expect(updates.of("lead")).toBe("Looking at the PR.")
  expect(updates.of("agent")).toBeNull()
  events.push({ kind: "update", paneId: "lead", text: "Now the tests." })
  expect(updates.of("lead")).toBe("Now the tests.")
  events.push({ kind: "update", paneId: "lead", text: " (quiet) " })
  expect(updates.of("lead")).toBeNull()
  events.push({ kind: "update", paneId: "lead", text: "Again." })
  events.push({ kind: "update", paneId: "lead", text: null })
  expect(updates.of("lead")).toBeNull()
  events.push({ kind: "update", paneId: "lead", text: "Still on it." })
  lead = "new-lead"
  expect(updates.of("lead")).toBeNull()
  updates.stop()
  expect(shortUpdate("x".repeat(MAX_LIVE_UPDATE + 50))).toHaveLength(MAX_LIVE_UPDATE)
})
