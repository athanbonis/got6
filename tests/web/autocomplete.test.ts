import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { SpaceIndex, type IndexSource } from "../../web/src/autocompleteIndex.js"
import { filterLinks, hashQuery, linkItems } from "../../web/src/autocompleteLinks.js"
import { bestMatch, initialsOf } from "../../web/src/autocompleteMatch.js"
import { caretWord, ghostFor, ghostKey } from "../../web/src/autocompleteSuggest.js"
import { findTicketKeys, findTokens, isCodeLike } from "../../web/src/autocompleteTokens.js"
import { insideOpenFence } from "../../web/src/codeFence.js"
import { continueList } from "../../web/src/composeFormat.js"

function source(extra: Partial<IndexSource> = {}): IndexSource {
  return { spaceName: "payments", agentNames: ["eta-fix", "reviewer-2"], repoNames: ["sample-api"], repoFiles: [], tickets: [], messages: [], ...extra }
}

function built(messages: string[], extra: Partial<IndexSource> = {}): SpaceIndex {
  const index = new SpaceIndex()
  index.sync(source({ ...extra, messages: messages.map((text, i) => ({ id: `m${i}`, text })) }))
  return index
}

function ghost(index: SpaceIndex, typed: string) {
  return ghostFor(typed, typed.length, typed.length, index)
}

const NONE = { shift: false, alt: false, ctrl: false, meta: false }

test("code-like words: camel, dotted, snake, digits; never plain prose", () => {
  for (const word of ["ReceivedData", "CustomerInfo.Manual", "retry_window", "PAY-1432", "port-call-sync", "eta/round.ts"]) expect(isCodeLike(word), word).toBe(true)
  for (const word of ["the", "parser", "Monday", "ab", "I"]) expect(isCodeLike(word), word).toBe(false)
})

test("tokens: dotted names also give their parts; URLs are skipped; kebab in prose is weak", () => {
  const found = findTokens("see CustomerInfo.ManualOpenPortCalls and https://example.test/a/B_c-d, well-known `port-call-sync`")
  const texts = found.map((token) => token.text)
  expect(texts).toContain("CustomerInfo.ManualOpenPortCalls")
  expect(texts).toContain("ManualOpenPortCalls")
  expect(texts).not.toContain("B_c-d")
  expect(found.find((token) => token.text === "well-known")?.strong).toBe(false)
  expect(found.find((token) => token.text === "port-call-sync")?.strong).toBe(true)
  expect(findTicketKeys("PAY-1432 and abc-12, ALSO X-1 and PROJ-99")).toEqual(["PAY-1432", "PROJ-99"])
})

test("index: reads each message once; a weak kebab word counts only after a second sighting", () => {
  const index = new SpaceIndex()
  index.sync(source({ messages: [{ id: "a", text: "the well-known issue" }] }))
  expect(ghost(index, "well-kn")).toBeNull()
  index.sync(source({ messages: [{ id: "a", text: "the well-known issue" }] }))
  expect(ghost(index, "well-kn")).toBeNull()
  index.sync(source({ messages: [{ id: "a", text: "the well-known issue" }, { id: "b", text: "again well-known" }] }))
  expect(ghost(index, "well-kn")?.name).toBe("well-known")
})

test("matching: prefix, then camel-hump, then loose letters", () => {
  const index = built(["CustomerInfo.ManualOpenPortCalls and PortCallService.retry_window"])
  expect(ghost(index, "CustomerInfo.Man")).toMatchObject({ text: "ualOpenPortCalls", replace: false })
  expect(ghost(index, "CIMOPC")).toMatchObject({ name: "CustomerInfo.ManualOpenPortCalls", replace: true })
  expect(ghost(index, "PCS")).toMatchObject({ name: "PortCallService.retry_window".split(".")[0], replace: true })
  expect(ghost(index, "PortCallSrv")?.replace).toBe(true)
  expect(ghost(index, "xyzq_w")).toBeNull()
  expect(initialsOf("CustomerInfo.ManualOpenPortCalls")).toBe("cimopc")
})

test("ranking: more recent and more frequent wins within a kind", () => {
  const index = built(["ReceivedDataParser", "ReceivedDataParser", "ReceivedDataWriter"])
  expect(ghost(index, "ReceivedData")?.name).toBe("ReceivedDataParser")
  index.used("ReceivedDataWriter")
  index.used("ReceivedDataWriter")
  index.used("ReceivedDataWriter")
  expect(ghost(index, "ReceivedData")?.name).toBe("ReceivedDataWriter")
  expect(bestMatch("ReceivedDataWriter", index)?.entry.text).not.toBe("ReceivedDataWriter")
})

test("names of the space, agents, repos, tickets and repo files are in the index", () => {
  const index = built(["see PAY-1432"], { repoFiles: ["PortCallRepository", "round.ts"] })
  expect(ghost(index, "PortCallRep")?.name).toBe("PortCallRepository")
  expect(ghost(index, "PAY-14")?.name).toBe("PAY-1432")
  expect(ghost(index, "sample-a")?.name).toBe("sample-api")
  expect(ghost(index, "reviewer-")?.name).toBe("reviewer-2")
})

test("prose and short words never trigger", () => {
  const index = built(["ReceivedData and PortCallService"])
  for (const typed of ["the parser", "Hello Rec", "ab", "Rece", "I think Re"]) expect(ghost(index, typed), typed).toBeNull()
})

test("a capitalised word inside a sentence only finishes on a prefix, never at the start", () => {
  const index = built(["PortCallService"])
  expect(ghost(index, "ok Port")?.name).toBe("PortCallService")
  expect(ghost(index, "Port")).toBeNull()
  expect(ghost(index, "ok Pcs")).toBeNull()
})

test("@ in the middle finishes an agent; @ at the start is left to the mention list", () => {
  const index = built([])
  expect(ghost(index, "ask @rev")?.name).toBe("reviewer-2")
  expect(ghost(index, "@rev")).toBeNull()
})

test("grey text shows only at the end of a line, with no selection, and not inside a word", () => {
  const index = built(["ReceivedDataParser"])
  const typed = "fix ReceivedDa"
  expect(ghostFor(typed + " more", typed.length, typed.length, index)).toBeNull()
  expect(ghostFor(typed + "\nnext", typed.length, typed.length, index)?.name).toBe("ReceivedDataParser")
  expect(ghostFor(typed, 4, typed.length, index)).toBeNull()
  expect(ghostFor(typed + "ta", typed.length, typed.length, index)).toBeNull()
})

test("caret word: sigil, start and whether it begins the message", () => {
  expect(caretWord("hi #pay", 7, 7)).toMatchObject({ sigil: "#", word: "pay", start: 3, atStart: false })
  expect(caretWord("@rev", 4, 4)).toMatchObject({ sigil: "@", atStart: true })
  expect(caretWord("a b", 1, 3)).toBeNull()
})

test("keys: Tab takes only while a suggestion shows; Enter never; Esc hides; modifiers are left alone", () => {
  expect(ghostKey("Tab", NONE, true)).toBe("accept")
  expect(ghostKey("Tab", NONE, false)).toBeNull()
  expect(ghostKey("Enter", NONE, true)).toBeNull()
  expect(ghostKey("Escape", NONE, true)).toBe("dismiss")
  expect(ghostKey("Escape", NONE, false)).toBeNull()
  expect(ghostKey("Tab", { ...NONE, shift: true }, true)).toBeNull()
  expect(ghostKey("Tab", { ...NONE, ctrl: true }, true)).toBeNull()
})

test("Tab inside code blocks and lists: a suggestion shows there too, and without one Tab is untouched", () => {
  const index = built(["ReceivedDataParser"])
  const block = "```ts\nconst p = new ReceivedDa"
  expect(insideOpenFence(block, block.length)).toBe(true)
  expect(ghost(index, block)?.name).toBe("ReceivedDataParser")
  expect(ghostKey("Tab", NONE, ghost(index, block) !== null)).toBe("accept")
  const bullet = "- check ReceivedDa"
  expect(continueList(bullet, { start: bullet.length, end: bullet.length })).not.toBeNull()
  expect(ghost(index, bullet)?.name).toBe("ReceivedDataParser")
  const numbered = "1. rename ReceivedDa"
  expect(ghost(index, numbered)?.name).toBe("ReceivedDataParser")
  // No suggestion: Tab is not ours, in a block or a list.
  for (const plain of ["```\nplain words", "- plain words", "1. plain words"]) {
    expect(ghostKey("Tab", NONE, ghost(index, plain) !== null), plain).toBeNull()
  }
})

test("# list: tickets then PRs, short form, filtered by key, number or title", () => {
  const items = linkItems(
    [
      { label: "Round ETAs after the timezone shift", url: "https://github.com/acme/sample-api/pull/57" },
      { label: "PAY-1432", url: "https://acme.atlassian.net/browse/PAY-1432" },
      { label: "Docs", url: "https://example.test/x" },
    ],
    ["also PAY-1440 broke"],
  )
  expect(items.map((item) => item.insert)).toEqual(["sample-api#57", "PAY-1432", "PAY-1440"])
  expect(filterLinks(items, "").map((item) => item.insert)).toEqual(["PAY-1432", "PAY-1440", "sample-api#57"])
  expect(filterLinks(items, "57").map((item) => item.insert)).toEqual(["sample-api#57"])
  expect(filterLinks(items, "timezone")).toHaveLength(1)
  expect(hashQuery(caretWord("see #pa", 7, 7))).toBe("pa")
  expect(hashQuery(caretWord("see pa", 6, 6))).toBeNull()
})

// A plain prefix scan of every word, timed in the same run, so the budget follows how busy the machine is.
let scanHits = 0
function naiveScan(words: string[], typed: string[], runs: number): number {
  const start = performance.now()
  for (let i = 0; i < runs; i++) {
    const query = typed[i % typed.length].toLowerCase()
    for (const word of words) if (word.toLowerCase().startsWith(query)) scanHits++
  }
  return (performance.now() - start) / runs
}

test("budget: a keystroke on a large index costs at most twice a plain scan of it", () => {
  const index = new SpaceIndex()
  const files = Array.from({ length: 20_000 }, (_, i) => `Module${i % 700}Service${i}Handler.ts`)
  const messages = Array.from({ length: 3_000 }, (_, i) => ({ id: `m${i}`, text: `check CustomerInfo${i % 50}.ManualOpenPortCalls${i} and port_call_sync_${i} in eta/round${i}.ts` }))
  index.sync(source({ repoFiles: files, messages }))
  expect(index.entries.size).toBeGreaterThan(20_000)
  const typed = ["CustomerInfo1.Man", "CIMOPC", "Module12Serv", "MSH", "port_call_s", "xqzvwk_zz", "eta/rou", "Handler"]
  for (const word of typed) ghost(index, `see ${word}`)
  const runs = 400
  const start = performance.now()
  for (let i = 0; i < runs; i++) ghost(index, `see ${typed[i % typed.length]}`)
  const each = (performance.now() - start) / runs
  const words = [...index.entries.keys()]
  naiveScan(words, typed, 20)
  const baseline = naiveScan(words, typed, 100)
  expect(scanHits).toBeGreaterThan(0)
  expect(each).toBeLessThan(baseline * 2)
})

test("budget: tokenising and syncing a message is cheap, and a second sync of the same messages is nearly free", () => {
  const index = new SpaceIndex()
  const messages = Array.from({ length: 3_000 }, (_, i) => ({ id: `m${i}`, text: `check CustomerInfo${i}.ManualOpenPortCalls in eta/round.ts` }))
  index.sync(source({ messages }))
  const start = performance.now()
  for (let i = 0; i < 20; i++) index.sync(source({ messages }))
  expect((performance.now() - start) / 20).toBeLessThan(2)
})

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })
})
afterEach(() => vi.unstubAllGlobals())

test("preference: on by default, an explicit off stays off, saved per browser", async () => {
  const pref = await import("../../web/src/autocompletePref.js")
  pref.resetAutocompleteForTests()
  expect(pref.readAutocomplete()).toBe(true)
  pref.saveAutocomplete(false)
  expect(pref.readAutocomplete()).toBe(false)
  expect(store.get("got6.autocomplete")).toBe("off")
  pref.resetAutocompleteForTests()
  expect(pref.readAutocomplete()).toBe(false)
  pref.saveAutocomplete(true)
  pref.resetAutocompleteForTests()
  expect(pref.readAutocomplete()).toBe(true)
  store.set("got6.autocomplete", "on")
  expect(pref.readAutocomplete()).toBe(true)
})

test("preference: blocked storage keeps the choice for the visit", async () => {
  const pref = await import("../../web/src/autocompletePref.js")
  pref.resetAutocompleteForTests()
  vi.stubGlobal("window", {
    localStorage: {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })
  expect(pref.readAutocomplete()).toBe(true)
  pref.saveAutocomplete(false)
  expect(pref.readAutocomplete()).toBe(false)
})
