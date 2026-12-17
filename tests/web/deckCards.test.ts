import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import { ASK_OPTIONS, askChoice, askOptions, deckItems, deckKeyTarget, aboutText, canRetry, deckCards,deckFolds, deckIdOfKey, deckPlace, deliveryFailed, failureText, isTypingTarget, nextAfter, readDeckHidden, showAbout, stepCard, writeDeckHidden } from "../../web/src/deckCards.js"

const about = { workspaceId: "w1", space: "web-portal", paneId: "p1", agent: "sdk-bump", sessionId: null, pr: null }
const card = (id: string, priority: Decision["priority"], at: string, extra: Partial<Decision> = {}): Decision => ({ id, title: id, options: ["a", "b"], pick: 0, why: "w", assumed: [], priority, about, at, answer: null, ...extra })
const none = new Set<string>()

test("open cards go blocking, today, whenever, oldest first; answered and closed ones stay out", () => {
  const decisions = [
    card("t2", "today", "2026-12-01T10:02:00Z"),
    card("w1", "whenever", "2026-12-01T09:00:00Z"),
    card("b1", "blocking", "2026-12-01T10:05:00Z"),
    card("t1", "today", "2026-12-01T10:01:00Z"),
    card("done", "blocking", "2026-12-01T08:00:00Z", { answer: { option: 0, at: "t" } }),
    card("gone", "blocking", "2026-12-01T08:00:00Z", { closed: { how: "dismissed", at: "t" } }),
  ]
  expect(deckCards({ decisions, leaving: none, hidden: none }).map((decision) => decision.id)).toEqual(["b1", "t1", "t2", "w1"])
  expect(deckCards({ decisions, leaving: new Set(["t1"]), hidden: none }).map((decision) => decision.id)).toEqual(["b1", "t2", "w1"])
})

const askCard = (id: string, at: number) => ({ kind: "ask" as const, key: `ask-${id}`, ask: { id, paneId: "p", toolName: "Bash", description: "ls", at }, agent: "a", space: "s", workspaceId: "w", at })
const noCards = { decisions: [], leaving: none, hidden: none }

test("asks come oldest first, before open cards, and drop while leaving", () => {
  const decisions = [card("b1", "blocking", "2026-12-01T10:05:00Z")]
  expect(deckItems({ ...noCards, decisions, asks: [askCard("2", 5), askCard("1", 1)] }).map((item) => item.id)).toEqual(["ask-1", "ask-2", "b1"])
  expect(deckItems({ ...noCards, asks: [askCard("2", 5), askCard("1", 1)], leaving: new Set(["ask-2"]) }).map((item) => item.id)).toEqual(["ask-1"])
})

test("Allow and Deny are the two options; the lead's advice is kept when given", () => {
  expect(ASK_OPTIONS.map((_, option) => askChoice(option))).toEqual(["allow", "deny"])
  // A third button only where a rule was offered; it names the rule.
  expect(askOptions({})).toEqual(["Allow", "Deny"])
  expect(askOptions({ rule: "Bash(npm test:*)" })).toEqual(["Allow", "Deny", "Don't ask again: Bash(npm test:*)"])
  expect(askChoice(2)).toBe("always")
  const [item] = deckItems({ ...noCards, asks: [askCard("1", 1)], advice: { "1": " fine " } })
  expect(item?.kind === "ask" && item.advice).toBe("fine")
})

test("Enter, Space and letters never act on the deck; arrows only step", () => {
  const items = [{ id: "a" }, { id: "b" }]
  const key = (k: string) => ({ key: k, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false })
  for (const k of ["Enter", " ", "a", "y"]) expect(deckKeyTarget(key(k), items, "a", false)).toBeNull()
  expect(deckKeyTarget(key("ArrowRight"), items, "a", false)).toBe("b")
  expect(deckKeyTarget(key("ArrowRight"), items, "a", true)).toBeNull()
})

test("a card without options never shows; such questions go to the lead", () => {
  const decisions = [card("typed", "blocking", "2026-12-01T10:00:00Z", { options: [], pick: null }), card("pick", "today", "2026-12-01T10:01:00Z")]
  expect(deckCards({ decisions, leaving: none, hidden: none }).map((decision) => decision.id)).toEqual(["pick"])
})

test("an answer that didn't get through comes back first, until sent to the lead or hidden", () => {
  const dropped = card("f", "today", "2026-12-01T07:00:00Z", { answer: { option: 1, at: "t" }, delivery: { state: "dropped", why: "its tab was closed", at: "t" } })
  const unsure = card("u", "today", "2026-12-01T07:00:00Z", { answer: { option: 1, at: "t" }, delivery: { state: "unsure", at: "t" } })
  const viaLead = card("v", "today", "2026-12-01T07:00:00Z", { answer: { option: 1, at: "t" }, delivery: { state: "dropped", at: "t", viaLead: true } })
  const queued = card("q", "today", "2026-12-01T07:00:00Z", { answer: { option: 1, at: "t" }, delivery: { state: "queued", at: "t" } })
  const decisions = [card("b", "blocking", "2026-12-01T10:00:00Z"), dropped, unsure, viaLead, queued]
  expect(deckCards({ decisions, leaving: new Set(["f"]), hidden: none }).map((decision) => decision.id)).toEqual(["f", "u", "b"])
  expect(deckCards({ decisions, leaving: none, hidden: new Set(["u"]) }).map((decision) => decision.id)).toEqual(["f", "b"])
  expect(deliveryFailed(queued)).toBe(false)
  expect(failureText(dropped)).toBe("Couldn't reach sdk-bump; its tab was closed.")
  expect(failureText(unsure)).toBe("May not have reached sdk-bump.")
  expect(canRetry(dropped)).toBe(true)
  expect(canRetry(unsure)).toBe(false)
})

test("paging keeps the shown card by id, steps without wrapping, and moves on after an answer", () => {
  const cards = [{ id: "a" }, { id: "b" }, { id: "c" }]
  expect(deckPlace(cards, null)).toBe(0)
  expect(deckPlace(cards, "c")).toBe(2)
  expect(deckPlace(cards, "missing")).toBe(0)
  expect(stepCard(cards, "a", -1)).toBeNull()
  expect(stepCard(cards, "a", 1)).toBe("b")
  expect(stepCard(cards, "c", 1)).toBeNull()
  expect(nextAfter(cards, "b")).toBe("c")
  expect(nextAfter(cards, "c")).toBe("b")
  expect(nextAfter([{ id: "a" }], "a")).toBeNull()
})

test("the about line shows only when the question doesn't name the place, or open cards span spaces", () => {
  const plain = card("x", "today", "t", { question: "Move to SDK 4.2 or stay on 4.1?" })
  const named = card("y", "today", "t", { question: "Should sdk-bump port the retry hook?" })
  const inContext = card("z", "today", "t", { question: "Port it now?", context: "web-portal fails on 4.2." })
  expect(aboutText(plain)).toBe("web-portal · sdk-bump")
  expect(showAbout(plain, [plain])).toBe(true)
  expect(showAbout(named, [named])).toBe(false)
  expect(showAbout(inContext, [inContext])).toBe(false)
  const elsewhere = card("o", "today", "t", { about: { ...about, workspaceId: "w2" } })
  expect(showAbout(named, [named, elsewhere])).toBe(true)
  expect(showAbout(card("n", "today", "t", { about: { ...about, space: null, agent: null } }), [])).toBe(false)
})

test("the deck folds while the owner writes past three lines or a long line", () => {
  expect(deckFolds("short")).toBe(false)
  expect(deckFolds("a\nb\nc")).toBe(false)
  expect(deckFolds("a\nb\nc\nd")).toBe(true)
  expect(deckFolds("x".repeat(181))).toBe(true)
})

test("arrows page only when focus isn't in a text box", () => {
  expect(isTypingTarget(null)).toBe(false)
  expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false)
  expect(isTypingTarget({ tagName: "textarea" })).toBe(true)
  expect(isTypingTarget({ tagName: "INPUT" })).toBe(true)
  expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true)
})

test("hidden failed cards are kept in the browser", () => {
  const kept = new Map<string, string>()
  const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
  expect(readDeckHidden(store)).toEqual(new Set())
  writeDeckHidden(store, new Set(["a", "b"]))
  expect(readDeckHidden(store)).toEqual(new Set(["a", "b"]))
  expect(readDeckHidden({ getItem: () => "{bad", setItem: () => undefined })).toEqual(new Set())
})

test("a Lead row key maps to its deck card id", () => {
  expect(deckIdOfKey("card-d7")).toBe("d7")
  expect(deckIdOfKey("ask-12")).toBe("ask-12")
})
