import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { Guarded, RunFresh } from "../../src/server/engine/freshGuard.js"
import { createToneWatch, type LeadState } from "../../src/server/lead/leadTone.js"
import { createLeadWake } from "../../src/server/lead/leadWake.js"
import { leadIntroText } from "../../src/server/lead/leadTools.js"
import { LEAD_MODES, toneParagraph } from "../../src/shared/leadModes.js"

test("the prompt carries each mode's tone and is unchanged for Default", () => {
  const plain = leadIntroText("Boss", "memo")
  expect(leadIntroText("Boss", "memo", "default")).toBe(plain)
  expect(leadIntroText("Boss", "memo", "nonsense")).toBe(plain)
  for (const mode of LEAD_MODES.filter((one) => one.id !== "default")) {
    const text = leadIntroText("Boss", "memo", mode.id)
    expect(text).toContain(toneParagraph(mode.id))
    // Same rules: only the tone paragraph differs.
    expect(text.replace(`${toneParagraph(mode.id)}\n\n`, "")).toBe(plain)
    expect(text.trimEnd().split("\n").at(-1)).toBe(plain.trimEnd().split("\n").at(-1))
  }
})

test("the watch tells a running lead once, and only on a real change", () => {
  const watch = createToneWatch("default")
  expect(watch.check("default", "running")).toBeNull()
  expect(watch.check("wingman", "running")).toContain("Tone changed to Wingman.")
  expect(watch.check("wingman", "running")).toBeNull()
  expect(watch.check("chatty", "running")).toContain("Tone changed to Natural.")
  // Back to a value already told: nothing new.
  expect(watch.check("natural", "running")).toBeNull()
  expect(watch.check("relaxed", "running")).toBeNull()
})

test("no lead running: no note, and the new mode counts as known", () => {
  const watch = createToneWatch("default")
  expect(watch.check("mission", "off")).toBeNull()
  expect(watch.check("mission", "running")).toBeNull()
})

test("a paused lead is told after it resumes, unless the mode went back", () => {
  const watch = createToneWatch("default")
  expect(watch.check("straight", "paused")).toBeNull()
  expect(watch.check("straight", "running")).toContain("Tone changed to Straight shooter.")
  expect(watch.check("default", "paused")).toBeNull()
  expect(watch.check("straight", "running")).toBeNull()
})

test("a lead started now gets the mode in its role text, not a note", () => {
  const watch = createToneWatch("default")
  expect(watch.forStart("colleague")).toBe("colleague")
  expect(watch.check("colleague", "running")).toBeNull()
})

const SNAP: EngineSnapshot = {
  spaces: [{ id: "desk", label: "Lead desk" }],
  agents: [{ paneId: "lead", tabId: "t1", workspaceId: "desk", name: "Boss", agentType: "claude", status: "working", sessionId: "s1", cwd: "C:/desk" }],
}

// The note goes through the lead wake's one send path: a fresh snapshot under the guard, once, held while busy.
function wired() {
  const sends: string[] = []
  const messages: Message[] = []
  let status: "idle" | "working" = "working"
  let state: LeadState = "running"
  const run: RunFresh = async <T,>(work: (fresh: EngineSnapshot) => Promise<T>): Promise<Guarded<T>> => ({ ok: true, value: await work(structuredClone(SNAP)) })
  const wake = createLeadWake({
    run,
    lead: () => ({ paneId: "lead", workspaceId: "desk", paused: false }),
    isIdle: () => status === "idle",
    messages: () => messages,
    send: async (lead, text) => {
      sends.push(text)
      return { ok: true, message: { kind: "reply", id: "x", workspaceId: "desk", paneId: lead.paneId, agentName: lead.name, agentType: "claude", at: "x", text: "", transcriptPath: "" } as Message }
    },
    now: () => 0,
  })
  const watch = createToneWatch("default")
  let mode = "default"
  const poll = async (): Promise<void> => {
    const note = watch.check(mode, state)
    if (note !== null) wake.notice(note)
    await wake.check(SNAP)
  }
  return { sends, poll, setMode: (value: string) => (mode = value), setIdle: () => (status = "idle"), setState: (value: LeadState) => (state = value) }
}

test("the change note is held while the lead is busy, then sent once", async () => {
  const { sends, poll, setMode, setIdle } = wired()
  setMode("wingman")
  await poll()
  expect(sends).toEqual([])
  setIdle()
  await poll()
  await poll()
  expect(sends).toHaveLength(1)
  expect(sends[0]).toContain("Tone changed to Wingman.")
})

test("no note when the value did not change or no lead runs", async () => {
  const { sends, poll, setMode, setIdle, setState } = wired()
  setIdle()
  await poll()
  setMode("default")
  await poll()
  setState("off")
  setMode("relaxed")
  await poll()
  setState("running")
  await poll()
  expect(sends).toEqual([])
})
