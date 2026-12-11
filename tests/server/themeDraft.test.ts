import { beforeEach, describe, expect, test } from "vitest"
import { MAX_CUSTOM_THEMES, MAX_DRAFTS } from "../../src/shared/customThemes.js"
import { themeById, type ThemeTokens } from "../../src/shared/themes.js"
import { createMemoryCustomThemes, type CustomThemes } from "../../src/server/settings/customThemes.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { leadMcpTools } from "../../src/server/lead/leadTools.js"
import { LEAD_MAKE_THEME_TOOL, LEAD_TOOL_NAMES } from "../../src/server/engine/toolNames.js"
import { draftTheme } from "../../src/server/settings/themeDraft.js"
import { LEAD_TOOL_TIERS } from "../../src/server/lead/leadStructural.js"

function tokens(): ThemeTokens {
  const found = themeById("paper")
  if (found === null) throw new Error("paper is missing")
  return found.tokens
}

let store: CustomThemes
let count = 0
beforeEach(() => {
  count = 0
  store = createMemoryCustomThemes({ persist: async () => undefined, initial: [], newId: () => `custom-${(count++).toString(16).padStart(8, "0")}` })
})

describe("draftTheme", () => {
  test("stores a valid proposal as a draft and says it is not applied", async () => {
    const done = await draftTheme(store, { name: "Warm sepia", tokens: tokens() })
    expect(done.ok).toBe(true)
    if (done.ok) expect(done.text).toMatch(/not applied/i)
    expect(store.list().map((theme) => [theme.name, theme.draft])).toEqual([["Warm sepia", true]])
  })

  test("refuses non-token keys, bad colours and weak contrast, and stores nothing", async () => {
    for (const input of [{ name: "x", tokens: { ...tokens(), css: "body{}" } }, { name: "x", tokens: tokens(), css: "body{}" }, { name: "x", tokens: { ...tokens(), bg: "#fff" } }, { name: "x", tokens: { ...tokens(), text: "#f7f3e8" } }, "x", null]) {
      const done = await draftTheme(store, input)
      expect(done.ok, JSON.stringify(input)).toBe(false)
    }
    expect(store.list()).toEqual([])
  })

  test("never stores anything but drafts, and stops at 5 drafts", async () => {
    for (let at = 0; at < MAX_DRAFTS; at += 1) expect((await draftTheme(store, { name: `D${at}`, tokens: tokens() })).ok).toBe(true)
    const over = await draftTheme(store, { name: "One more", tokens: tokens() })
    expect(over.ok).toBe(false)
    if (!over.ok) expect(over.error).toMatch(/keep or delete/i)
    expect(store.list().every((theme) => theme.draft)).toBe(true)
  })

  test("stops when the owner has 20 themes", async () => {
    for (let at = 0; at < MAX_CUSTOM_THEMES; at += 1) await store.add({ name: `T${at}`, tokens: tokens() }, { draft: false })
    const done = await draftTheme(store, { name: "More", tokens: tokens() })
    expect(done.ok).toBe(false)
    expect(store.list().length).toBe(MAX_CUSTOM_THEMES)
  })
})

describe("make_theme tool", () => {
  const snapshot: EngineSnapshot = { spaces: [{ id: "desk", label: "Lead desk" }], agents: [] }
  function list(withTheme: boolean) {
    const desk = createMemoryLeadDesk()
    return leadMcpTools({
      active: () => "ok",
      snapshot: () => snapshot,
      messages: () => [],
      acknowledged: () => new Set(),
      waiting: () => new Map(),
      deskWorkspaceId: () => "desk",
      decisions: () => desk.data().decisions,
      addDecision: (decision) => desk.addDecision(decision),
      withdraw: (id, reason) => desk.close(id, { how: "withdrawn", at: "t", reason }),
      ...(withTheme ? { makeTheme: (input: unknown) => draftTheme(store, input) } : {}),
    })
  }

  test("is a lead tool with a just-do tier, offered only where themes are kept", () => {
    expect(LEAD_TOOL_NAMES).toContain(LEAD_MAKE_THEME_TOOL)
    expect(LEAD_TOOL_TIERS[LEAD_MAKE_THEME_TOOL]).toBe("just_do")
    expect(list(true).map((tool) => tool.name)).toContain(LEAD_MAKE_THEME_TOOL)
    expect(list(false).map((tool) => tool.name)).not.toContain(LEAD_MAKE_THEME_TOOL)
  })

  test("a call makes a draft and applies nothing", async () => {
    const tool = list(true).find((candidate) => candidate.name === LEAD_MAKE_THEME_TOOL)
    expect(tool).toBeDefined()
    const out = await tool?.call({ name: "Warm sepia", tokens: tokens() })
    expect(out?.isError).toBe(false)
    expect(store.list()).toHaveLength(1)
    expect(store.list()[0]?.draft).toBe(true)
    const refused = await tool?.call({ name: "Bad", tokens: { ...tokens(), bg: "red" } })
    expect(refused?.isError).toBe(true)
    expect(store.list()).toHaveLength(1)
  })
})
