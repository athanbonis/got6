import { describe, expect, test } from "vitest"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { flatItems, itemLabel, itemsForKey, queryKey, searchGroups, searchHint, snippet, type SearchGroup } from "../../web/src/search.js"
import { fold, queryWords } from "../../src/shared/searchText.js"

function agent(paneId: string, name: string, extra: Partial<Agent> = {}): Agent {
  return {
    paneId,
    tabId: paneId.replace(":p", ":t"),
    workspaceId: paneId.split(":")[0],
    name,
    agentType: "example",
    status: "idle",
    sessionId: null,
    cwd: "",
    managed: true,
    gone: false,
    subagents: [],
    usage: null,
    delegate: false,
    model: null,
    avatar: null,
    ...extra,
  }
}

function reply(id: string, paneId: string, text: string, at: string): Message {
  return { id, kind: "reply", workspaceId: paneId.split(":")[0], paneId, agentName: "writer", agentType: "example", at, text, transcriptPath: "" }
}

function prompt(id: string, paneId: string, text: string, at: string): Message {
  return { id, kind: "prompt", workspaceId: paneId.split(":")[0], paneId, agentName: "writer", agentType: "example", at, text, queued: false }
}

const spaces: Space[] = [
  { id: "w1", label: "billing", homeFolder: null, homeLabel: null, topic: "", links: [] },
  { id: "w2", label: "Search-API", homeFolder: null, homeLabel: null, topic: "", links: [] },
]
const agents = [agent("w1:p1", "planner"), agent("w2:p1", "searcher"), agent("w2:p2", "old-search", { gone: true })]
const messages: Message[] = [
  reply("m1", "w1:p1", "The **invoice** export is done.", "2026-01-01T10:00:00.000Z"),
  prompt("m2", "w1:p1", "Please check the   invoice\ntotals", "2026-01-01T11:00:00.000Z"),
  { id: "m3", kind: "blocked", workspaceId: "w2", paneId: "w2:p1", agentName: "searcher", agentType: "example", at: "2026-01-01T12:00:00.000Z" },
  reply("m4", "w2:p1", "Search index rebuilt, invoice search works", "2026-01-01T09:00:00.000Z"),
]
// The server's matches stand in as every message: the plain-text check decides what shows.
const input = { spaces, agents, found: messages }

function titles(groups: SearchGroup[]): string[] {
  return groups.map((group) => group.title)
}

function ids(group: SearchGroup): string[] {
  return group.items.map((item) => (item.kind === "message" ? item.hit.message.id : itemLabel(item)))
}

describe("fold and queryWords", () => {
  test("folding ignores case, accents and dotted or dotless I, whatever the locale", () => {
    expect(fold("İstanbul")).toBe(fold("istanbul"))
    expect(fold("ISTANBUL")).toBe("istanbul")
    expect(fold("Café")).toBe("cafe")
    expect(fold("ΟΔΟΣ")).toBe(fold("οδοσ"))
  })

  test("normalises whitespace and case into words", () => {
    expect(queryWords("  Invoice   TOTALS\t")).toEqual(["invoice", "totals"])
    expect(queryWords("   ")).toEqual([])
    expect(queryKey("  Invoice   TOTALS\t")).toBe("invoice totals")
  })
})

describe("searchGroups", () => {
  test("an empty query lists the switcher entries in the switcher's order", () => {
    const { groups } = searchGroups("  ", input)
    expect(titles(groups)).toEqual(["Jump to"])
    expect(ids(groups[0])).toEqual(["Activity", "billing", "Search-API", "planner · billing", "searcher · Search-API"])
  })

  test("groups spaces, agents and messages, leaving out empty groups", () => {
    const { groups } = searchGroups("search", input)
    expect(titles(groups)).toEqual(["Spaces", "Agents", "Messages"])
    expect(groups[0].items).toEqual([{ kind: "space", id: "w2", label: "Search-API" }])
    expect(groups[1].items).toEqual([{ kind: "agent", name: "searcher", spaceId: "w2", spaceLabel: "Search-API" }])
    expect(titles(searchGroups("planner", input).groups)).toEqual(["Agents"])
    expect(searchGroups("nothing here", input).groups).toEqual([])
  })

  test("Spaces and Activity stay findable", () => {
    expect(searchGroups("act", input).groups[0]).toEqual({ title: "Go to", items: [{ kind: "activity" }] })
    expect(searchGroups("SPACES", input).groups[0]).toEqual({ title: "Go to", items: [{ kind: "home" }] })
  })

  test("\"decisions\" opens the Decisions tab; a space name after it opens it filtered", () => {
    expect(searchGroups("decisions", input).groups[0]).toEqual({ title: "Go to", items: [{ kind: "decisions", spaceId: null, label: "Decisions" }] })
    expect(searchGroups("DEC", input).groups[0]?.items[0]).toEqual({ kind: "decisions", spaceId: null, label: "Decisions" })
    expect(searchGroups("decisions bill", input).groups[0]?.items).toEqual([{ kind: "decisions", spaceId: "w1", label: "Decisions · billing" }])
    expect(searchGroups("decisions nonesuch", input).groups).toEqual([])
    expect(searchGroups("de", input).groups.flatMap((group) => group.items).some((item) => item.kind === "decisions")).toBe(false)
    expect(itemLabel({ kind: "decisions", spaceId: "w1", label: "Decisions · billing" })).toBe("Decisions · billing")
  })

  test("messages match on folded plain text with normalised whitespace, newest first", () => {
    const { groups } = searchGroups("INVOICE totals", input)
    expect(titles(groups)).toEqual(["Messages"])
    expect(ids(groups[0])).toEqual(["m2"])
    expect(ids(searchGroups("invoice", input).groups[0])).toEqual(["m2", "m1", "m4"])
    expect(ids(searchGroups("istanbul", { ...input, found: [reply("x", "w1:p1", "İstanbul office", "2026-01-02T00:00:00.000Z")] }).groups[0])).toEqual(["x"])
  })

  test("formatting markers are not matched and several words must all match", () => {
    expect(searchGroups("**invoice**", input).groups).toEqual([])
    expect(searchGroups("invoice export", input).groups[0].items).toHaveLength(1)
    expect(searchGroups("export rebuilt", input).groups).toEqual([])
  })

  test("message hits carry the agent and space shown for them", () => {
    const named = { ...input, agents: [agent("w1:p1", "renamed"), ...agents.slice(1)] }
    const item = searchGroups("export", named).groups[0].items[0]
    expect(item.kind === "message" && { agentName: item.hit.agentName, spaceLabel: item.hit.spaceLabel }).toEqual({ agentName: "renamed", spaceLabel: "billing" })
  })

  test("caps messages at 30", () => {
    const many = { ...input, found: Array.from({ length: 45 }, (_, index) => reply(`n${index}`, "w1:p1", `needle ${index}`, new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString())) }
    const items = searchGroups("needle", many).groups[0].items
    expect(items).toHaveLength(30)
    expect(items[0].kind === "message" && items[0].hit.message.id).toBe("n44")
  })

  test("messages wait for the server's matches, and the result says whether they are in", () => {
    expect(searchGroups("invoice", { ...input, found: null })).toEqual({ groups: [], complete: false })
    expect(searchGroups("billing", { ...input, found: null }).groups[0].title).toBe("Spaces")
    expect(searchGroups("invoice", input).complete).toBe(true)
  })

  test("a match the server found but the plain text does not have is left out", () => {
    const found = [reply("y", "w1:p1", "see [the docs](https://example.com/zebra)", "2026-01-02T00:00:00.000Z")]
    expect(searchGroups("zebra", { ...input, found }).groups).toEqual([])
  })

  test("flatItems keeps the group order for keyboard moves", () => {
    expect(flatItems(searchGroups("search", input).groups).map((item) => item.kind)).toEqual(["space", "agent", "message"])
  })
})

describe("itemsForKey", () => {
  const search = (query: string) => flatItems(searchGroups(query, input).groups)

  test("pasting then pressing Enter acts on the pasted text, not on the results still shown", () => {
    const shown = search("")
    expect(itemLabel(shown[0])).toBe("Activity")
    expect(itemLabel(itemsForKey("billing", "", shown, search)[0])).toBe("billing")
  })

  test("the shown results are used when they belong to the typed text", () => {
    const shown = search("search")
    expect(itemsForKey(" Search ", "search", shown, () => [])).toBe(shown)
  })
})

describe("snippet", () => {
  test("keeps a short text whole and marks every match of every word", () => {
    expect(snippet("Invoice totals and invoice dates", ["invoice", "dates"])).toEqual({
      text: "Invoice totals and invoice dates",
      marks: [
        [0, 7],
        [19, 26],
        [27, 32],
      ],
    })
  })

  test("marks point into the original text when folding changes its length", () => {
    const result = snippet("ﬁﬁ istanbul", ["istanbul"])
    expect(result.text.slice(result.marks[0][0], result.marks[0][1])).toBe("istanbul")
    const accented = snippet("x İstanbul", ["istanbul"])
    expect(accented.text.slice(accented.marks[0][0], accented.marks[0][1])).toBe("İstanbul")
  })

  test("cuts a long text around the first match with ellipses", () => {
    const text = `${"a ".repeat(100)}needle${" b".repeat(100)}`
    const result = snippet(text, ["needle"])
    expect(result.text.startsWith("…")).toBe(true)
    expect(result.text.endsWith("…")).toBe(true)
    expect(result.text.length).toBeLessThanOrEqual(122)
    const [start, end] = result.marks[0]
    expect(result.text.slice(start, end)).toBe("needle")
  })

  test("never splits a surrogate pair at the cut", () => {
    const text = `${"😀".repeat(40)} needle ${"😀".repeat(80)}`
    const result = snippet(text, ["needle"])
    expect(result.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })

  test("merges overlapping matches", () => {
    expect(snippet("abcdef", ["abc", "bcd"]).marks).toEqual([[0, 4]])
  })
})

describe("searchHint", () => {
  test("shows the Mac key on a Mac and Ctrl elsewhere", () => {
    expect(searchHint("MacIntel")).toBe("⌘K")
    expect(searchHint("iPad")).toBe("⌘K")
    expect(searchHint("Win32")).toBe("Ctrl K")
    expect(searchHint("")).toBe("Ctrl K")
  })
})
