import { expect, test } from "vitest"
import { freshSession, MAX_SHIFTS, parseEngineSessions, type EngineSession } from "../../src/server/engine/engineSessions.js"

const SESSION: EngineSession = { paneId: "pp-1", tabId: "pt-1", workspaceId: "pw-1", spaceLabel: "garden", name: "fixer", agentType: "claude", cwd: "C:/work", sessionId: "s1" }

test("a fresh start keeps the ended session as a shift, the newest last and at most the cap", () => {
  const fresh = freshSession(SESSION, 1000)
  expect(fresh).toEqual({ ...SESSION, sessionId: null, shifts: [{ sessionId: "s1", endedAt: 1000 }] })
  expect(freshSession({ ...SESSION, sessionId: null }, 2000)).toEqual({ ...SESSION, sessionId: null })
  let many: EngineSession = SESSION
  for (let i = 0; i < MAX_SHIFTS + 5; i++) many = { ...freshSession(many, i), sessionId: `s${i + 2}` }
  expect(many.shifts).toHaveLength(MAX_SHIFTS)
  expect(many.shifts?.at(-1)?.endedAt).toBe(MAX_SHIFTS + 4)
})

test("saved shifts load; a broken list is dropped and the session kept", () => {
  const good = { ...SESSION, shifts: [{ sessionId: "s0", endedAt: 5 }] }
  const bad = { ...SESSION, paneId: "pp-2", shifts: [{ sessionId: 3 }] }
  expect(parseEngineSessions(JSON.stringify([good, bad]))).toEqual([good, { ...SESSION, paneId: "pp-2" }])
})
