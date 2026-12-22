import { expect, test } from "vitest"
import { NO_PICK, allPresets, migrateRoleModels, newPresetId, parsePick, parsePresets, presetFor, presetRoleModels, targetFor, type BuiltInId, type PresetPick } from "../../src/shared/presets.js"
import type { Role } from "../../src/shared/roleModels.js"

const pick = (model: string | null, effort: string | null = null, kind: string | null = "alpha"): PresetPick => ({ kind, provider: null, model, effort })
const roles = (lead: PresetPick, rest: PresetPick = NO_PICK): Record<Role, PresetPick> => ({ lead, builder: rest, reviewer: rest, quiet: rest })
const BUILT: Record<BuiltInId, Record<Role, PresetPick>> = { thrifty: roles(pick("small")), standard: roles(pick("mid")), deep: roles(pick("big", "high")) }

test("a pick from JSON: names only, a provider needs a kind, anything odd is refused", () => {
  expect(parsePick({ kind: "alpha", model: "m-1", effort: "high" })).toEqual({ kind: "alpha", provider: null, model: "m-1", effort: "high" })
  expect(parsePick({ provider: "router", model: "m" })).toEqual({ kind: null, provider: null, model: "m", effort: null })
  expect(parsePick({ kind: "Alpha" })).toBeNull()
  expect(parsePick({ kind: "alpha", model: "bad id" })).toBeNull()
  expect(parsePick("alpha")).toBeNull()
})

test("presets.json: odd entries dropped, unknown active or project ids fall back", () => {
  const state = parsePresets({ active: "gone", saved: [{ id: "night", name: " Night  shift ", roles: {} }, { id: "night", name: "Twice", roles: {} }, { id: "Bad Id", name: "x", roles: {} }], projects: { w1: "night", w2: "gone", w3: "deep" } })
  expect(state.active).toBe("standard")
  expect(state.saved.map((one) => [one.id, one.name])).toEqual([["night", "Night shift"]])
  expect(state.projects).toEqual({ w1: "night", w3: "deep" })
  expect(parsePresets("junk")).toEqual({ active: "standard", saved: [], projects: {} })
})

test("the built-ins come first, an edited one replaces how it came, then the owner's own", () => {
  const state = parsePresets({ active: "deep", saved: [{ id: "night", name: "Night", roles: {} }, { id: "thrifty", name: "Thrifty", roles: { lead: { kind: "alpha", model: "tiny" } } }] })
  const list = allPresets(state, BUILT)
  expect(list.map((one) => one.id)).toEqual(["thrifty", "standard", "deep", "night"])
  expect(list[0]?.roles.lead.model).toBe("tiny")
  expect(list.map((one) => one.builtIn)).toEqual([true, true, true, false])
  // Reset shows only on an edited built-in; one saved back as it came is not edited.
  expect(list.map((one) => one.edited)).toEqual([true, undefined, undefined, undefined])
  const same = allPresets(parsePresets({ saved: [{ ...list[1], roles: BUILT.standard }] }), BUILT)
  expect(same[1]?.edited).toBe(false)
  // A research line set on a built-in is an edit too, so Reset shows and clears it.
  const research = { mode: "on", budget: { usd: 2, minutes: 10, model: null } }
  const withResearch = allPresets(parsePresets({ saved: [{ ...list[1], roles: BUILT.standard, research }] }), BUILT)
  expect(withResearch[1]?.edited).toBe(true)
})

test("a project's own preset wins over the Got6 preset; null is the Got6 one", () => {
  const state = parsePresets({ active: "deep", projects: { w1: "thrifty" } })
  expect(presetFor(state, BUILT, "w1").id).toBe("thrifty")
  expect(presetFor(state, BUILT, "w2").id).toBe("deep")
  expect(presetFor(state, BUILT, null).id).toBe("deep")
})

test("a new id never takes a built-in's, 'active' or one in use", () => {
  expect(newPresetId("Night shift!", [])).toBe("night-shift")
  expect(newPresetId("Night shift", ["night-shift"])).toBe("night-shift-2")
  expect(newPresetId("Deep", [])).toBe("deep-own")
  expect(newPresetId("active", [])).toBe("active-own")
  expect(newPresetId("???", [])).toBe("preset")
})

test("a pick with no kind keeps the agent's place and uses only ids its kind has", () => {
  const has = (kind: string, what: "model" | "effort", id: string) => kind === "alpha" && (what === "model" ? id === "m-1" : id === "high")
  expect(targetFor(pick("m-1", "high", null), { kind: "alpha", provider: null }, has)).toEqual({ kind: "alpha", provider: null, model: "m-1", effort: "high" })
  expect(targetFor(pick("m-1", "high", null), { kind: "beta", provider: null }, has)).toEqual({ kind: "beta", provider: null, model: null, effort: null })
  // On a provider the model is the provider's own: left as its default.
  expect(targetFor(pick("m-1", null, null), { kind: "alpha", provider: "router" }, has)).toEqual({ kind: "alpha", provider: "router", model: null, effort: null })
  expect(targetFor({ kind: "beta", provider: "router", model: "x/y", effort: null }, { kind: "alpha", provider: null }, has)).toEqual({ kind: "beta", provider: "router", model: "x/y", effort: null })
})

test("migration: each space's role choices become its own preset and the Got6 preset keeps the lead's choice", () => {
  const spaces = [
    { id: "w1", label: "Harbor app", roles: { builder: { model: "m-1" }, quiet: { effort: "low" } } },
    { id: "w2", label: "Plain", roles: {} },
    { id: "w3", label: "Harbor app", roles: { reviewer: { model: "m-2", effort: "high" } } },
  ]
  const lead = pick("m-9", "medium")
  const state = migrateRoleModels(parsePresets({}), spaces, lead)
  expect(state.active).toBe("my-setup")
  const mine = state.saved.find((one) => one.id === "my-setup")
  expect(mine?.roles).toEqual({ lead, builder: NO_PICK, reviewer: NO_PICK, quiet: NO_PICK })
  expect(state.projects).toEqual({ w1: "harbor-app", w3: "harbor-app-2" })
  const w1 = state.saved.find((one) => one.id === "harbor-app")
  expect(w1?.name).toBe("Harbor app")
  expect(w1?.roles.builder).toEqual({ kind: null, provider: null, model: "m-1", effort: null })
  expect(w1?.roles.quiet).toEqual({ kind: null, provider: null, model: null, effort: "low" })
  expect(w1?.roles.lead).toEqual(NO_PICK)
  // Nothing lost: what a start used before is what it uses now.
  const after = (spaceId: string) => presetRoleModels(presetFor(state, BUILT, spaceId))
  expect(after("w1")).toEqual(spaces[0]?.roles)
  expect(after("w3")).toEqual(spaces[2]?.roles)
  expect(after("w2")).toEqual({ lead: { model: "m-9", effort: "medium" } })
})

test("a start's role models leave out a provider's model", () => {
  const preset = { id: "x", name: "X", what: "", builtIn: false, roles: roles(pick("m-1", "high"), { kind: "alpha", provider: "router", model: "x/y", effort: "low" }) }
  expect(presetRoleModels(preset)).toEqual({ lead: { model: "m-1", effort: "high" }, builder: { effort: "low" }, reviewer: { effort: "low" }, quiet: { effort: "low" } })
})
