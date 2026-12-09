import { describe, expect, test } from "vitest"
import { DEFAULT_SLOT_SETTINGS, estimateTokens, gateVerdict, parseSlotSettings, planGate, prSize, sourceLabel, tokensText, type Found, type SlotResult } from "../../src/shared/qualityGate.js"

const ci = (name: string) => ({ kind: "ci", name }) as const
const skill = { kind: "skill", name: "pre-pr", command: "/pre-pr" } as const
const got6 = { kind: "got6" } as const

describe("prSize", () => {
  test("small under 200 lines", () => {
    expect(prSize([{ path: "src/a.ts", added: 40, removed: 6 }]).size).toBe("small")
  })
  test("big over 200 lines", () => {
    const size = prSize([{ path: "src/a.ts", added: 150, removed: 60 }])
    expect(size.size).toBe("big")
    expect(size.lines).toBe(210)
  })
  test("big when it touches auth, money or migrations", () => {
    expect(prSize([{ path: "src/auth/login.ts", added: 1, removed: 0 }]).size).toBe("big")
    expect(prSize([{ path: "db/migrations/001.sql", added: 1, removed: 0 }]).size).toBe("big")
    expect(prSize([{ path: "src/billing.ts", added: 1, removed: 0 }]).why).toContain("billing")
  })
  test("uncounted files add nothing", () => {
    expect(prSize([{ path: "logo.png", added: null, removed: null }]).lines).toBe(0)
  })
})

describe("planGate", () => {
  const found: Found[] = [
    { slot: "tests", source: ci("test workflow") },
    { slot: "security", source: ci("OSV") },
    { slot: "review", source: skill },
  ]

  test("company first: found slots are not filled by Got6, empty ones are", () => {
    const plans = planGate({ size: "big", found, settings: DEFAULT_SLOT_SETTINGS })
    const by = (slot: string) => plans.find((plan) => plan.slot === slot)
    expect(by("tests")).toMatchObject({ got6: false, ask: [], read: [ci("test workflow")] })
    expect(by("review")).toMatchObject({ got6: false, ask: [skill], read: [] })
    expect(by("fresh")).toMatchObject({ got6: true, ask: [got6] })
  })

  test("Got6 only ignores what the repo has", () => {
    const plans = planGate({ size: "big", found, settings: { ...DEFAULT_SLOT_SETTINGS, tests: "got6" } })
    expect(plans.find((plan) => plan.slot === "tests")).toMatchObject({ company: [], read: [], ask: [got6] })
  })

  test("both keeps the repo check and adds Got6", () => {
    const plans = planGate({ size: "big", found, settings: { ...DEFAULT_SLOT_SETTINGS, security: "both" } })
    expect(plans.find((plan) => plan.slot === "security")).toMatchObject({ read: [ci("OSV")], ask: [got6], got6: true })
  })

  test("a small PR asks no agent for security, review or fresh eyes, but still reads CI", () => {
    const plans = planGate({ size: "small", found, settings: DEFAULT_SLOT_SETTINGS })
    expect(plans.find((plan) => plan.slot === "security")).toMatchObject({ read: [ci("OSV")], ask: [] })
    expect(plans.find((plan) => plan.slot === "review")).toMatchObject({ ask: [], skipped: "Small PR: full gate only." })
    expect(plans.find((plan) => plan.slot === "tests")?.skipped).toBeNull()
    expect(estimateTokens(plans)).toBeLessThan(estimateTokens(planGate({ size: "big", found, settings: DEFAULT_SLOT_SETTINGS })))
  })

  test("Got6's own code health is the free extension, never an asked check", () => {
    const plans = planGate({ size: "big", found: [], settings: DEFAULT_SLOT_SETTINGS })
    expect(plans.find((plan) => plan.slot === "health")).toMatchObject({ got6: true, ask: [] })
  })
})

describe("gateVerdict", () => {
  const result = (slot: SlotResult["slot"], state: SlotResult["state"], extra: Partial<SlotResult> = {}): SlotResult => ({ slot, state, summary: "x", source: got6, ...extra })

  test("failed tests block", () => {
    expect(gateVerdict([result("tests", "fail")])).toMatchObject({ ready: false, blocked: ["tests"], label: "Not ready: tests failed" })
  })
  test("a severe security finding blocks, a mild one warns", () => {
    expect(gateVerdict([result("security", "fail", { severe: true })]).blocked).toEqual(["security"])
    expect(gateVerdict([result("security", "warn")])).toMatchObject({ ready: true, blocked: [], warnings: 1 })
  })
  test("health, review and fresh eyes only warn, even when failed", () => {
    expect(gateVerdict([result("health", "fail"), result("review", "fail"), result("fresh", "warn")])).toMatchObject({ ready: true, warnings: 3, label: "Ready, with 3 warnings" })
  })
  test("running is not ready", () => {
    expect(gateVerdict([result("tests", "pass"), result("security", "running")])).toMatchObject({ ready: false, label: "Still checking" })
  })
})

test("parseSlotSettings keeps good values and defaults the rest", () => {
  expect(parseSlotSettings({ tests: "got6", security: "nope", review: "both" })).toEqual({ ...DEFAULT_SLOT_SETTINGS, tests: "got6", review: "both" })
  expect(parseSlotSettings(null)).toEqual(DEFAULT_SLOT_SETTINGS)
})

test("source labels and token text", () => {
  expect(sourceLabel(skill)).toBe("your pre-pr skill")
  expect(sourceLabel(ci("OSV"))).toBe("CI · OSV")
  expect(sourceLabel(got6)).toBe("Got6")
  expect(tokensText(0)).toBe("No agent tokens")
  expect(tokensText(35_000)).toBe("About 35k tokens")
})
