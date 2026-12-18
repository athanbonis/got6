import { expect, test } from "vitest"
import { createLeadReminder, toneReminder } from "../../src/server/lead/leadReminder.js"
import { LEAD_MODES } from "../../src/shared/leadModes.js"

const NOTES = "Short sentences.\nNo emojis."

test("the reminder carries the mode tone, its examples and the style notes", () => {
  const text = toneReminder("natural", NOTES)
  expect(text).toContain("Tone: Write like a tech lead")
  expect(text).toContain("- Short sentences.")
  for (const example of LEAD_MODES.find((mode) => mode.id === "natural")?.examples ?? []) expect(text).toContain(example)
})

test("Default still says so, so a lead resumed from another mode returns to its usual tone", () => {
  expect(toneReminder("default", "")).toMatch(/usual tone/)
  expect(toneReminder("default", NOTES)).toContain("- No emojis.")
})

test("an old saved value and nonsense read as their mode", () => {
  expect(toneReminder("chatty", "")).toBe(toneReminder("natural", ""))
  expect(toneReminder("relaxed", "")).toBe(toneReminder("natural", ""))
  expect(toneReminder("zzz", "")).toBe(toneReminder("default", ""))
})

test("a resumed lead gets the reminder once, with the mode current at that moment", () => {
  let mode = "default"
  const reminder = createLeadReminder(() => toneReminder(mode, ""))
  mode = "natural"
  expect(reminder.take("lead")).toContain("texting the owner")
  expect(reminder.take("lead")).toBeNull()
  mode = "straight"
  expect(reminder.take("lead")).toBeNull()
})

test("a lead started now already has the mode in its role text: no reminder", () => {
  const reminder = createLeadReminder(() => "x")
  reminder.started("lead")
  expect(reminder.take("lead")).toBeNull()
})

test("a send the engine refused gives the reminder back", () => {
  const reminder = createLeadReminder(() => "x")
  expect(reminder.take("lead")).toBe("x")
  reminder.giveBack("lead")
  expect(reminder.take("lead")).toBe("x")
  expect(reminder.take("lead")).toBeNull()
})

test("each pane has its own", () => {
  const reminder = createLeadReminder(() => "x")
  expect(reminder.take("a")).toBe("x")
  expect(reminder.take("b")).toBe("x")
})

test("the reminder tells a resumed lead how to react, as its old role text may not", () => {
  const text = toneReminder("default", NOTES)
  expect(text).toContain("call react with 👍")
  expect(text).toContain("reply with just (quiet)")
  expect(text).toContain("call react with 👀 first, before any other tool call")
  expect(text).toContain("then do the work and reply as usual")
  expect(text).toContain("style notes about emojis don't rule it out")
})
