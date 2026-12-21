import { expect, test } from "vitest"
import { freshSession, type EngineSession } from "../../src/server/engine/engineSessions.js"
import { checkPick, gapFirstMessage, planSwitch, switchGate, type SwitchInput } from "../../src/server/engine/placeSwitch.js"
import { placeKey, samePlace } from "../../src/shared/place.js"

const login = { kind: "claude", provider: null, model: null, effort: null }
const openRouter = { kind: "claude", provider: "openrouter", model: "openai/gpt-5", effort: null }
const codex = { kind: "codex", provider: null, model: null, effort: null }
const plan = (patch: Partial<SwitchInput>) => planSwitch({ current: login, target: login, shifts: [], targetResumes: true, lead: false, ...patch })

test("same place: nothing when nothing changes, same when the model or effort does", () => {
  expect(plan({})).toEqual({ step: "none" })
  expect(plan({ target: { ...login, model: "claude-sonnet-5-6" } })).toEqual({ step: "same" })
  expect(plan({ target: { ...login, effort: "high" } })).toEqual({ step: "same" })
  // A provider is a place of its own, even on the same kind.
  expect(plan({ current: openRouter, target: { ...openRouter, model: "x-ai/grok-4" } })).toEqual({ step: "same" })
})

test("another place is a fresh session unless the agent ran there before and the kind resumes", () => {
  expect(plan({ target: openRouter })).toEqual({ step: "fresh" })
  expect(plan({ target: codex })).toEqual({ step: "fresh" })
  const shifts = [
    { sessionId: "old-1", endedAt: 100, kind: "codex", provider: null },
    { sessionId: "old-2", endedAt: 200, kind: "claude", provider: "openrouter" },
    { sessionId: "old-3", endedAt: 300, kind: "codex", provider: null },
  ]
  // The newest one there.
  expect(plan({ target: codex, shifts })).toEqual({ step: "resume", sessionId: "old-3", endedAt: 300 })
  expect(plan({ target: openRouter, shifts })).toEqual({ step: "resume", sessionId: "old-2", endedAt: 200 })
  expect(plan({ target: codex, shifts, targetResumes: false })).toEqual({ step: "fresh" })
})

test("a shift without its place is never guessed, and the lead always starts fresh", () => {
  expect(plan({ target: codex, shifts: [{ sessionId: "older", endedAt: 50 }] })).toEqual({ step: "fresh" })
  expect(plan({ target: codex, lead: true, shifts: [{ sessionId: "old", endedAt: 50, kind: "codex", provider: null }] })).toEqual({ step: "fresh" })
})

test("mid-turn: a switch waits for the turn only when asked, else it is busy; idle goes", () => {
  expect(switchGate({ step: "fresh" }, true, "now")).toBe("go")
  expect(switchGate({ step: "same" }, false, "now")).toBe("busy")
  expect(switchGate({ step: "fresh" }, false, "after-turn")).toBe("queue")
  expect(switchGate({ step: "none" }, false, "now")).toBe("go")
})

test("a pick from a body: kind checked by shape, empty values are defaults, anything odd is refused", () => {
  expect(checkPick({ kind: "claude", provider: "", model: null })).toEqual(login)
  expect(checkPick({ kind: "claude", provider: "openrouter", model: "openai/gpt-5", effort: "high" })).toEqual({ ...openRouter, effort: "high" })
  expect(checkPick({ kind: "Claude!" })).toBeNull()
  expect(checkPick({ kind: "claude", model: 7 })).toBeNull()
  expect(checkPick({ kind: "claude", model: "x".repeat(201) })).toBeNull()
  expect(checkPick("claude")).toBeNull()
})

test("places compare by kind and provider only", () => {
  expect(samePlace(login, { ...login, provider: null })).toBe(true)
  expect(samePlace(login, openRouter)).toBe(false)
  expect(placeKey(login)).toBe("claude")
  expect(placeKey(openRouter)).toBe("claude:openrouter")
})

test("the gap message says how long the agent was away and carries the note", () => {
  const text = gapFirstMessage("OpenRouter", 25 * 60_000, "## Current state\nTests pass.")
  expect(text).toContain("after 25 min on OpenRouter")
  expect(text).toContain("## Current state")
  expect(gapFirstMessage("Codex", 3 * 3_600_000, "  ")).not.toContain("\n")
})

const session: EngineSession = { paneId: "p1", tabId: "t1", workspaceId: "w1", spaceLabel: "s", name: "alpha", agentType: "claude", cwd: "/w", sessionId: "s-now", shifts: [{ sessionId: "s-codex", endedAt: 10, kind: "codex", provider: null }] }

test("a fresh session for a switch keeps where the ended one ran and changes kind", () => {
  const next = freshSession(session, 99, { kind: "codex", provider: "openrouter" })
  expect(next.agentType).toBe("codex")
  expect(next.sessionId).toBeNull()
  expect(next.shifts?.at(-1)).toEqual({ sessionId: "s-now", endedAt: 99, kind: "claude", provider: "openrouter" })
})

test("going back resumes that session and takes it out of the shifts", () => {
  const next = freshSession(session, 99, { kind: "codex", resumeId: "s-codex", provider: null })
  expect(next.sessionId).toBe("s-codex")
  expect(next.shifts).toEqual([{ sessionId: "s-now", endedAt: 99, kind: "claude", provider: null }])
})

test("a plain fresh start records no place, as before", () => {
  expect(freshSession(session, 99).shifts?.at(-1)).toEqual({ sessionId: "s-now", endedAt: 99 })
  expect(freshSession(session, 99).agentType).toBe("claude")
})
