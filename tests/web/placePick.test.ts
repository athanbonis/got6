import { expect, test } from "vitest"
import type { PlaceView } from "../../web/src/placeApi.js"
import {
  applyText,
  blockedText,
  checkedText,
  defaultPlaces,
  defaultStart,
  LIVE_SHOWN,
  modelRows,
  moveConfirmText,
  newAgentPick,
  pickStep,
  placeBadge,
  placeChipText,
  placeLabelOf,
  placeSwitchErrorText,
  priceText,
  tapApplies,
} from "../../web/src/placePick.js"

const login: PlaceView = { key: "claude", kind: "claude", provider: null, label: "Claude login", chip: "Claude", detail: "Claude Code, your login", state: "ready", models: "kind" }
const router: PlaceView = { key: "claude:or", kind: "claude", provider: "or", label: "OpenRouter", chip: "OpenRouter", detail: "Claude Code, OpenRouter key", state: "ready", models: "live", untried: true }
const local: PlaceView = { key: "claude:local", kind: "claude", provider: "local", label: "Local", chip: "Local", detail: "Claude Code, local server", state: "not-set-up", models: "fixed", fixedModels: ["qwen"] }
const opus = { id: "opus", label: "Opus 5.5" }
const high = { id: "high", label: "high" }

test("the chip names where it runs, the model and the effort", () => {
  expect(placeChipText({ account: null, model: "Opus 5.5", effort: "high", gone: false } as never, "Claude")).toBe("Claude · Opus 5.5 · high")
  expect(placeChipText({ account: "Work", model: undefined, effort: undefined, gone: false } as never, "Claude")).toBe("Work")
  expect(placeChipText({ account: null, model: "x", effort: null, gone: true } as never, "Claude")).toBe("Claude")
  expect(placeChipText({ account: null, model: null, effort: null, gone: false } as never, null)).toBeNull()
})

test("a pick is nothing, the same session, or a move", () => {
  const start = { kind: "claude", provider: null, model: "opus", effort: null }
  expect(pickStep(start, start)).toBe("none")
  expect(pickStep(start, { ...start, effort: "high" })).toBe("same")
  expect(pickStep(start, { ...start, provider: "or" })).toBe("move")
  expect(pickStep(start, { ...start, kind: "codex" })).toBe("move")
})

test("only a same-place tap on an idle running agent applies at once", () => {
  expect(tapApplies("agent", "same", false)).toBe(true)
  expect(tapApplies("lead", "same", false)).toBe(true)
  expect(tapApplies("agent", "same", true)).toBe(false)
  expect(tapApplies("agent", "move", false)).toBe(false)
  expect(tapApplies("new", "same", false)).toBe(false)
  expect(tapApplies("default", "same", false)).toBe(false)
})

test("the button says what it will do", () => {
  expect(applyText("agent", "same", true, "OpenRouter")).toBe("Switch after this turn")
  expect(applyText("agent", "move", false, "OpenRouter")).toBe("Switch to OpenRouter…")
  expect(applyText("new", "move", false, "OpenRouter")).toBe("Use this")
  expect(applyText("default", "move", false, "OpenRouter")).toBe("Save default")
})

test("prices read in and out per million, free when both are 0", () => {
  expect(priceText(3, 15)).toBe("$3 / $15")
  expect(priceText(0.5, 1.25)).toBe("$0.5 / $1.25")
  expect(priceText(0, 0)).toBe("free")
  expect(priceText(null, 1)).toBeNull()
})

test("live rows: the first few, search, the picked one kept, unusable greyed", () => {
  const live = Array.from({ length: 12 }, (_, n) => ({ id: `m/${n}`, name: `Model ${n}`, inM: 1, outM: 2, usable: n !== 1 }))
  const rows = modelRows(router, [opus], live, "", false, ["m/11"])
  expect(rows.map((row) => row.id)).toEqual([...live.slice(0, LIVE_SHOWN).map((model) => model.id), "m/11"])
  expect(rows[1]).toMatchObject({ disabled: true, note: "Not offered for your key" })
  expect(rows[0]).toMatchObject({ disabled: false, note: "$1 / $2" })
  expect(modelRows(router, [opus], live, "model 10", false, []).map((row) => row.id)).toEqual(["m/10"])
  expect(modelRows(router, [opus], live, "", true, [])).toHaveLength(12)
})

test("kind and fixed places list their own models", () => {
  expect(modelRows(login, [opus], null, "", false, [])).toEqual([{ id: "opus", label: "Opus 5.5", note: null, disabled: false }])
  expect(modelRows(router, [opus], null, "", false, []).map((row) => row.id)).toEqual(["opus"])
  expect(modelRows(local, [opus], null, "", false, []).map((row) => row.id)).toEqual(["qwen"])
})

test("the model on now shows even when the kind's list lacks it, by name when known", () => {
  const rows = modelRows(login, [opus], null, "", false, ["claude-opus-5-1", null, "claude-opus-5-1"], new Map([["claude-opus-5-1", "Opus 5.1"]]))
  expect(rows.map((row) => [row.id, row.label])).toEqual([["opus", "Opus 5.5"], ["claude-opus-5-1", "Opus 5.1"]])
  expect(modelRows(login, [opus], null, "", false, ["opus", "odd-id"]).map((row) => row.label)).toEqual(["Opus 5.5", "odd-id"])
})

test("a place that isn't ready says why, with its fix", () => {
  expect(blockedText(login)).toBeNull()
  expect(blockedText({ ...login, state: "signed-out" })).toEqual({ text: "Claude login isn't signed in. Sign in once and it shows here as ready.", fix: "Sign in" })
  expect(blockedText(local)?.fix).toBe("Set up")
  expect(blockedText({ ...router, state: "off" })?.fix).toBe("Set up")
  expect(placeBadge(login)).toBeNull()
  expect(placeBadge(local)).toBe("Not set up")
  expect(placeBadge({ ...login, state: "signed-out" })).toBe("Not signed in")
  expect(placeBadge({ ...login, state: "not-installed" })).toBe("Not installed")
  expect(blockedText({ ...login, state: "not-installed" })?.fix).toBe("Open Setup")
})

test("how long ago the list was read", () => {
  expect(checkedText(100_000, 90_000)).toBe("checked just now")
  expect(checkedText(10 * 60_000, 0)).toBe("checked 10 min ago")
  expect(checkedText(3 * 3_600_000, 0)).toBe("checked 3 h ago")
})

test("a failed switch says the agent stays where it was", () => {
  expect(placeSwitchErrorText("Ada", { ok: false, error: "failed", note: null })).toBe("The switch didn't go through. Ada stays where it was.")
  expect(placeSwitchErrorText("Ada", { ok: false, error: "not_ready", note: "OpenRouter has no key." })).toBe("OpenRouter has no key.")
  expect(placeSwitchErrorText("Ada", { ok: false, error: "agent_busy", note: null })).toContain("Switch after this turn")
})

test("the move confirm says fresh with a handover, and says so for the lead", () => {
  const lines = moveConfirmText("Ada", router, false)
  expect(lines[0]).toContain("fresh session on OpenRouter with a handover note")
  expect(lines).toContain("Same folder and branch. The old session is kept.")
  expect(moveConfirmText("Got6", router, true)[0]).toContain("The lead starts a fresh session")
})

test("a new agent keeps only listed models and efforts", () => {
  expect(newAgentPick({ kind: "claude", provider: "or", model: "x/live", effort: "high" }, [opus], [high])).toEqual({ kind: "claude", provider: "or", model: null, effort: "high" })
  expect(newAgentPick({ kind: "claude", provider: null, model: "opus", effort: "max" }, [opus], [high])).toEqual({ kind: "claude", provider: null, model: "opus", effort: null })
})

test("a pick not yet running reads as place, model and effort", () => {
  expect(placeLabelOf([login, router], { kind: "claude", provider: null, model: "opus", effort: "high" }, [opus], [high])).toBe("Claude · Opus 5.5 · high")
  expect(placeLabelOf([login], { kind: "codex", provider: null, model: null, effort: null }, [], [])).toBe("codex · Default")
})

test("a project default offers one login and the API places", () => {
  const codex: PlaceView = { ...login, key: "codex", kind: "codex", label: "Codex", chip: "Codex" }
  const shown = defaultPlaces([login, codex, router])
  expect(shown.map((place) => place.label)).toEqual(["Normal login", "OpenRouter"])
  expect(defaultStart(shown, "or")).toEqual({ kind: "claude", provider: "or", model: null, effort: null })
  expect(defaultStart(shown, null)).toEqual({ kind: "claude", provider: null, model: null, effort: null })
})
