import { expect, test } from "vitest"
import { NO_PICK, type Preset, type PresetPick } from "../../src/shared/presets.js"
import type { Role } from "../../src/shared/roleModels.js"
import type { PlaceView } from "../../web/src/placeApi.js"
import { changedRoles, footText, movedText, pickLine, pickerStart, type Labels } from "../../web/src/presetText.js"

const place = (kind: string, provider: string | null, chip: string, state: PlaceView["state"] = "ready"): PlaceView => ({ key: provider === null ? kind : `${kind}:${provider}`, kind, provider, label: chip, chip, detail: "", state, models: provider === null ? "kind" : "live" })
const LABELS: Labels = {
  places: [place("alpha", null, "Alpha"), place("beta", null, "Beta"), place("alpha", "router", "Router")],
  modelsFor: (kind) => (kind === "alpha" ? [{ id: "a-big", label: "Big 2" }] : [{ id: "b-1", label: "Beta One" }]),
  effortsFor: () => [{ id: "high", label: "High" }],
}
const pick = (kind: string | null, model: string | null, effort: string | null = null, provider: string | null = null): PresetPick => ({ kind, provider, model, effort })
const preset = (builder: PresetPick, reviewer: PresetPick = NO_PICK): Preset => ({ id: "x", name: "X", what: "", builtIn: false, roles: { lead: NO_PICK, builder, reviewer, quiet: NO_PICK } as Record<Role, PresetPick> })

test("a role line: the model and effort, the place only when it isn't the first kind's own login", () => {
  expect(pickLine(pick("alpha", "a-big", "high"), LABELS)).toBe("Big 2 · High")
  expect(pickLine(pick("beta", "b-1"), LABELS)).toBe("Beta · Beta One")
  expect(pickLine(pick("alpha", "vendor/coder", "high", "router"), LABELS)).toBe("Router · vendor/coder · High")
  expect(pickLine(NO_PICK, LABELS)).toBe("Default")
  // From before presets, no kind: any kind's label.
  expect(pickLine(pick(null, "b-1"), LABELS)).toBe("Beta One")
})

test("which roles a switch changes", () => {
  expect(changedRoles(preset(pick("alpha", "a")), preset(pick("alpha", "b")))).toEqual(["builder"])
  expect(changedRoles(preset(pick("alpha", "a")), preset(pick("alpha", "a")))).toEqual([])
})

test("what moved, in plain words", () => {
  expect(movedText("Deep", { now: 2, queued: 1, kept: [] })).toBe("Deep is on. 2 agents switched. 1 agent switches when its turn ends.")
  expect(movedText("Deep", { now: 0, queued: 2, kept: ["ada"] })).toBe("Deep is on. 2 agents switch when their turn ends. ada couldn't move and stays as before.")
  expect(movedText("Deep", { now: 0, queued: 0, kept: [] })).toBe("Deep is on. Running agents were on it already; new ones start on it.")
})

test("the sheet's foot names own picks and projects on their own preset", () => {
  expect(footText([], [])).toBeNull()
  expect(footText([{ name: "ada" }], [{ label: "Harbor", preset: "Deep" }])).toBe("ada is on its own pick; a switch moves it back. Harbor has its own preset, Deep.")
  expect(footText(["a", "b", "c", "d", "e"].map((name) => ({ name })), [])).toBe("5 agents are on their own pick (a, b, c and 2 more); a switch moves them back.")
})

test("the picker starts on the pick's place, or the first ready one when it names no kind", () => {
  expect(pickerStart(pick("beta", "b-1"), LABELS.places)).toEqual({ kind: "beta", provider: null, model: "b-1", effort: null })
  expect(pickerStart(pick(null, "a-big", "high"), [place("beta", null, "Beta", "off"), ...LABELS.places])).toEqual({ kind: "alpha", provider: null, model: "a-big", effort: "high" })
})
