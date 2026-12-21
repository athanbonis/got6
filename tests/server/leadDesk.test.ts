import { expect, test } from "vitest"
import { aboutCardPrefix, discussedCard, agentDeliveryText, answerNoteText, answerText, answerWords, checkDecisionInput, tellsRaiser, ownerAnswerText, toLeadText, checkWithdrawInput, dismissText, MAX_HELD_JOBS, MAX_REASON, openDecisions, questionOf, sortDecisions, waitsForLead, type Decision, type NewDecision } from "../../src/shared/leadDesk.js"
import { createMemoryLeadDesk, MAX_ANSWERED_DECISIONS, MAX_CLOSED_DECISIONS, MAX_OPEN_DECISIONS, parseLeadDesk } from "../../src/server/lead/leadDesk.js"

const GOOD = { question: "Merge PR #64 into main?", options: ["Merge myself", "Ask for changes"], pick: "Merge myself", why: "Checks green, merlin approved.", assumed: ["Retries stay capped at 3."], priority: "blocking", space: "payments", agent: "athena", pr: "#64" }

test("a good card passes, with the pick as an index", () => {
  const checked = checkDecisionInput(GOOD)
  expect(checked).toEqual({ ok: true, input: { ...GOOD, pick: 0 } })
  expect(checkDecisionInput({ ...GOOD, pick: 1, assumed: undefined, space: undefined, agent: null, pr: 64 })).toMatchObject({ ok: true, input: { pick: 1, assumed: [], space: null, agent: null, pr: "#64" } })
})

test("every field is checked and capped", () => {
  const bad = (change: Record<string, unknown>) => checkDecisionInput({ ...GOOD, ...change }).ok
  expect(checkDecisionInput("x").ok).toBe(false)
  expect(bad({ question: "" })).toBe(false)
  expect(bad({ question: "x".repeat(91) })).toBe(false)
  expect(bad({ options: ["only one"] })).toBe(false)
  expect(bad({ options: ["a", "b", "c", "d", "e"] })).toBe(false)
  expect(bad({ options: ["a", "A"] })).toBe(false)
  expect(bad({ options: ["a", "y".repeat(33)] })).toBe(false)
  expect(bad({ pick: "Neither" })).toBe(false)
  expect(bad({ pick: 5 })).toBe(false)
  expect(bad({ why: "" })).toBe(false)
  expect(bad({ assumed: ["a", "b", "c", "d"] })).toBe(false)
  expect(bad({ priority: "urgent" })).toBe(false)
  expect(bad({ pr: "javascript:alert(1)" })).toBe(false)
  expect(bad({ pr: "https://evil.example/pull/1" })).toBe(false)
  expect(bad({ pr: "https://github.com/acme/api/pull/12" })).toBe(true)
  expect(bad({ space: 3 })).toBe(false)
})

test("line breaks fold into one line", () => {
  // title is still taken for the question, as older leads send it.
  const checked = checkDecisionInput({ ...GOOD, question: undefined, title: "Merge\n  it?" })
  expect(checked.ok && checked.input.question).toBe("Merge it?")
})

test("decide takes context, options with a reply in the owner's voice, and short why and assumed lines", () => {
  const checked = checkDecisionInput({ ...GOOD, context: "PR #64 in payments, from athena.", options: [{ label: "I'll merge it", reply: "I'll merge it." }, "Ask for changes"], pick: "I'll merge it" })
  expect(checked).toMatchObject({ ok: true, input: { context: "PR #64 in payments, from athena.", options: ["I'll merge it", "Ask for changes"], replies: ["I'll merge it.", null], pick: 0 } })
  expect(checkDecisionInput(GOOD)).not.toHaveProperty("input.replies")
  const bad = (change: Record<string, unknown>) => checkDecisionInput({ ...GOOD, ...change }).ok
  expect(bad({ context: "x".repeat(141) })).toBe(false)
  expect(bad({ options: [{ label: "a", reply: "y".repeat(91) }, "b"] })).toBe(false)
  expect(bad({ options: [{ reply: "Yes." }, "b"] })).toBe(false)
  expect(bad({ options: [3, "b"] })).toBe(false)
  expect(bad({ why: "w".repeat(121) })).toBe(false)
  expect(bad({ assumed: ["a".repeat(121)] })).toBe(false)
  expect(bad({ question: undefined })).toBe(false)
})

test("old cards without a question read their title", () => {
  expect(questionOf({ title: "Old long title?" })).toBe("Old long title?")
  expect(questionOf({ title: "t", question: "q?" })).toBe("q?")
})

const card = (id: string, priority: Decision["priority"], at: string, answer: Decision["answer"] = null): Decision => ({
  id,
  title: id,
  options: ["a", "b"],
  pick: 0,
  why: "w",
  assumed: [],
  priority,
  about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null },
  at,
  answer,
})

test("blocking first, then oldest; answered last, newest first", () => {
  const sorted = sortDecisions([
    card("old-today", "today", "2026-11-30T09:00:00Z"),
    card("new-blocking", "blocking", "2026-11-30T12:00:00Z"),
    card("done-early", "blocking", "2026-11-30T08:00:00Z", { option: 0, at: "2026-11-30T10:00:00Z" }),
    card("whenever", "whenever", "2026-11-30T07:00:00Z"),
    card("old-blocking", "blocking", "2026-11-30T10:00:00Z"),
    card("done-late", "today", "2026-11-30T08:00:00Z", { option: 1, at: "2026-11-30T11:00:00Z" }),
  ])
  expect(sorted.map((decision) => decision.id)).toEqual(["old-blocking", "new-blocking", "old-today", "whenever", "done-late", "done-early"])
})

test("the lead's note is compact: the card, whose pick, the owner's words, the question and where", () => {
  const decision = { ...card("x", "today", "t"), title: "Start a 4th agent?", options: ["Start", "Not now"], pick: 1, about: { workspaceId: "w2", space: "web-app", paneId: null, agent: null, sessionId: null, pr: null } }
  expect(answerText(decision, "Not now", 1)).toBe('Card x · your pick · "Not now"\nQ: Start a 4th agent? · web-app')
  expect(answerText({ ...decision, about: { ...decision.about, space: null } }, "Start", 0)).toBe('Card x · not your pick · "Start"\nQ: Start a 4th agent?')
  expect(answerText(decision, "Later, please", null)).toBe('Card x · typed · "Later, please"\nQ: Start a 4th agent? · web-app')
  const named = { ...decision, about: { ...decision.about, agent: "alpha" } }
  expect(answerText({ ...named, delivery: { state: "sent", at: "t" } }, "Start", 0)).toBe('Card x · not your pick · "Start"\nQ: Start a 4th agent? · web-app · alpha\nSent to alpha.')
  expect(answerText({ ...named, delivery: { state: "queued", at: "t" } }, "Start", 0)).toContain("\nQueued for alpha; it goes when alpha is free.")
  expect(answerText({ ...named, delivery: { state: "dropped", why: "it ended", at: "t" } }, "Start", 0)).toContain("\nNot delivered to alpha: it ended.")
  expect(answerText({ ...named, delivery: { state: "unsure", at: "t" } }, "Start", 0)).toContain("\nGot6 could not confirm it reached alpha; don't send it again.")
  expect(toLeadText({ ...named, delivery: { state: "dropped", why: "it ended", at: "t" } }, "Start", 0)).toBe('Card x · not your pick · "Start"\nQ: Start a 4th agent? · web-app · alpha\nIt didn\'t reach alpha (it ended). Pass it on if it still matters.')
  expect(ownerAnswerText(decision, "Start")).toBe('Decision "Start a 4th agent?": Start')
})

test("the agent gets only what the owner saw: the label or the typed text, never the lead's hidden reply", () => {
  const base = { ...card("x", "today", "t"), title: "Merge it?", options: ["Merge", "Wait"], replies: ["I'll merge it.", null] }
  expect(answerWords({ ...base, answer: { option: 0, at: "t" } })).toBe("I'll merge it.")
  expect(answerWords({ ...base, answer: { option: 1, at: "t" } })).toBe("Wait")
  expect(answerWords({ ...base, answer: { option: null, text: "Tomorrow.", at: "t" } })).toBe("Tomorrow.")
  expect(answerWords({ ...base, answer: null })).toBe("")
  expect(agentDeliveryText({ ...base, answer: { option: 0, at: "t" } })).toBe('Decision "Merge it?": Merge')
  const { replies: _replies, ...old } = base
  expect(agentDeliveryText({ ...old, answer: { option: 0, at: "t" } })).toBe('Decision "Merge it?": Merge')
})

const NEW: NewDecision = { title: "Merge?", options: ["Yes", "No"], pick: 0, why: "w", assumed: [], priority: "today", about: { workspaceId: "w1", space: "alpha", paneId: null, agent: null, sessionId: null, pr: null } }

test("the store saves before it keeps", async () => {
  const saved: string[] = []
  let n = 0
  const desk = createMemoryLeadDesk(async (text) => void saved.push(text), undefined, () => `d${++n}`, () => Date.parse("2026-11-30T12:00:00Z"))
  await desk.setDesk({ workspaceId: "w9", personId: "p1", paneId: "w9:p1" })
  const added = await desk.addDecision(NEW)
  expect(added).toMatchObject({ ok: true, bumped: false, decision: { id: "d1", at: "2026-11-30T12:00:00.000Z", answer: null } })
  expect(parseLeadDesk(saved.at(-1) ?? null)).toEqual(desk.data())
})

test("a repeat of an open card bumps it, not the count; answered once only", async () => {
  let n = 0
  const desk = createMemoryLeadDesk(undefined, undefined, () => `d${++n}`)
  await desk.addDecision(NEW)
  const again = await desk.addDecision({ ...NEW, title: "MERGE?", why: "newer" })
  expect(again).toMatchObject({ ok: true, bumped: true, decision: { id: "d1", why: "newer" } })
  expect(desk.data().decisions).toHaveLength(1)
  expect(await desk.answer("d1", 5, "t", "x")).toEqual({ ok: false, error: "bad_option" })
  expect(await desk.answer("d1", 1, "t", "No")).toMatchObject({ ok: true, decision: { answer: { option: 1, at: "t" } } })
  expect(await desk.answer("d1", 0, "t", "Yes")).toEqual({ ok: false, error: "answered" })
  expect(await desk.answer("nope", 0, "t", "Yes")).toEqual({ ok: false, error: "not_found" })
  await desk.reopen("d1")
  expect(desk.data().decisions[0]?.answer).toBeNull()
  // Answered, the same question makes a new card.
  await desk.answer("d1", 0, "t", "Yes")
  expect((await desk.addDecision(NEW)).ok && desk.data().decisions).toHaveLength(2)
})

test("a repeat never changes the options or pick the owner sees; an answer must name the option shown", async () => {
  let n = 0
  const desk = createMemoryLeadDesk(undefined, undefined, () => `d${++n}`)
  await desk.addDecision(NEW)
  const again = await desk.addDecision({ ...NEW, options: ["No", "Yes"], pick: 1, priority: "blocking", why: "newer", assumed: ["x"] })
  expect(again).toMatchObject({ ok: true, bumped: true, decision: { options: ["Yes", "No"], pick: 0, priority: "blocking", why: "newer", assumed: ["x"] } })
  expect(await desk.answer("d1", 0, "t", "No")).toEqual({ ok: false, error: "changed" })
  expect(desk.data().decisions[0]?.answer).toBeNull()
  expect((await desk.answer("d1", 0, "t", "Yes")).ok).toBe(true)
})

test("a delivery is saved with the answer, moves on only from the state given, and a restart mid-send reads as unsure", async () => {
  let saved = ""
  let n = 0
  const desk = createMemoryLeadDesk(async (text) => void (saved = text), undefined, () => `d${++n}`)
  await desk.addDecision({ ...NEW, about: { ...NEW.about, paneId: "w1:p1", agent: "alpha", sessionId: "s-1" } })
  await desk.answer("d1", 0, "t", "Yes", { state: "sending", at: "t" })
  expect(parseLeadDesk(saved).decisions[0]?.about.sessionId).toBe("s-1")
  expect(parseLeadDesk(saved).decisions[0]?.delivery).toEqual({ state: "unsure", why: "Got6 stopped while sending", at: "t" })
  expect(await desk.setDelivery("d1", { state: "sent", at: "u" }, ["queued"])).toBe(false)
  expect(await desk.setDelivery("d1", { state: "sent", at: "u" }, ["sending"])).toBe(true)
  expect(desk.data().decisions[0]?.delivery).toEqual({ state: "sent", at: "u" })
  await desk.reopen("d1")
  expect(desk.data().decisions[0]?.delivery).toBeUndefined()
})

test("an answer still queued for its agent is never trimmed", async () => {
  let n = 0
  const desk = createMemoryLeadDesk(undefined, undefined, () => `d${++n}`)
  await desk.addDecision({ ...NEW, title: "first" })
  await desk.answer("d1", 0, "2026-01-01", "Yes", { state: "queued", at: "t" })
  for (let index = 0; index < MAX_ANSWERED_DECISIONS + 1; index++) {
    const added = await desk.addDecision({ ...NEW, title: `q${index}` })
    if (added.ok) await desk.answer(added.decision.id, 0, "2026-02-01", "Yes")
  }
  expect(desk.data().decisions.some((decision) => decision.id === "d1")).toBe(true)
})

test("held jobs are saved first, taken once, put back first in line, and read back from the file", async () => {
  let saved = ""
  let n = 0
  const desk = createMemoryLeadDesk(async (text) => void (saved = text), undefined, () => `j${++n}`, () => 0)
  await desk.holdJob({ text: "First.", workspaceId: "w1", space: "alpha" })
  await desk.holdJob({ text: "Second.", workspaceId: null, space: null })
  expect(parseLeadDesk(saved).held).toEqual([
    { id: "j1", text: "First.", workspaceId: "w1", space: "alpha", at: "1970-01-01T00:00:00.000Z" },
    { id: "j2", text: "Second.", workspaceId: null, space: null, at: "1970-01-01T00:00:00.000Z" },
  ])
  const first = await desk.takeJob("j1")
  expect(await desk.takeJob("j1")).toBeNull()
  if (first) await desk.putBack(first)
  expect(desk.data().held.map((job) => job.id)).toEqual(["j1", "j2"])
  for (let index = 2; index < MAX_HELD_JOBS; index++) await desk.holdJob({ text: "x", workspaceId: null, space: null })
  expect(await desk.holdJob({ text: "one more", workspaceId: null, space: null })).toEqual({ ok: false, error: "too_many" })
})

test("a held follow-up keeps its chat line over a restart", async () => {
  let saved = ""
  const desk = createMemoryLeadDesk(async (text) => void (saved = text))
  await desk.holdJob({ text: "[Follow-up: ci] Look.", workspaceId: null, space: null, line: "Follow-up: ci" })
  expect(parseLeadDesk(saved).held[0]).toMatchObject({ text: "[Follow-up: ci] Look.", line: "Follow-up: ci" })
})

test("open cards are capped", async () => {
  const desk = createMemoryLeadDesk()
  for (let index = 0; index < MAX_OPEN_DECISIONS; index++) await desk.addDecision({ ...NEW, title: `q${index}` })
  expect(await desk.addDecision({ ...NEW, title: "one more" })).toEqual({ ok: false, error: "too_many" })
})

test("a broken or foreign file reads as empty; an old enabled field is ignored", () => {
  expect(parseLeadDesk(null)).toEqual({ workspaceId: null, personId: null, paneId: null, paused: false, decisions: [], started: [], held: [], sets: [] })
  expect(parseLeadDesk(JSON.stringify({ enabled: false, workspaceId: "w9" }))).toMatchObject({ workspaceId: "w9" })
  expect("enabled" in parseLeadDesk(JSON.stringify({ enabled: true }))).toBe(false)
})

test("an old file with the beta off and a saved lead loads paused; on, or with no lead, it loads as saved", () => {
  expect(parseLeadDesk(JSON.stringify({ enabled: false, workspaceId: "w9", paneId: "w9:p1" }))).toMatchObject({ paneId: "w9:p1", paused: true })
  expect(parseLeadDesk(JSON.stringify({ enabled: true, workspaceId: "w9", paneId: "w9:p1" })).paused).toBe(false)
  expect(parseLeadDesk(JSON.stringify({ workspaceId: "w9", paneId: "w9:p1" })).paused).toBe(false)
  expect(parseLeadDesk(JSON.stringify({ enabled: false, workspaceId: "w9" })).paused).toBe(false)
  expect(parseLeadDesk("{").decisions).toEqual([])
  const parsed = parseLeadDesk(JSON.stringify({ enabled: true, decisions: [{ id: "x" }, { ...card("ok", "today", "t"), pick: 9 }, card("good", "today", "t")] }))
  expect(parsed.decisions.map((decision) => decision.id)).toEqual(["good"])
})

test("dismissed or withdrawn, a card is closed once, without an answer; the newest 20 closed are kept", async () => {
  let n = 0
  const desk = createMemoryLeadDesk(undefined, undefined, () => `d${++n}`)
  await desk.addDecision(NEW)
  await desk.addDecision({ ...NEW, title: "Other?" })
  expect(await desk.close("d1", { how: "dismissed", at: "t1" })).toMatchObject({ ok: true, decision: { closed: { how: "dismissed", at: "t1" }, answer: null } })
  expect(await desk.close("d1", { how: "withdrawn", at: "t2", reason: "x" })).toEqual({ ok: false, error: "closed" })
  expect(await desk.answer("d1", 0, "t", "Yes")).toEqual({ ok: false, error: "closed" })
  expect(await desk.close("nope", { how: "dismissed", at: "t" })).toEqual({ ok: false, error: "not_found" })
  await desk.answer("d2", 0, "t", "Yes")
  expect(await desk.close("d2", { how: "dismissed", at: "t" })).toEqual({ ok: false, error: "answered" })
  expect(openDecisions(desk.data().decisions)).toBe(0)
  // Closed, the same question makes a new card.
  expect(await desk.addDecision(NEW)).toMatchObject({ ok: true, bumped: false })
  await desk.reopen("d1")
  expect(desk.data().decisions.find((decision) => decision.id === "d1")?.closed).toBeUndefined()
  for (let index = 0; index < MAX_CLOSED_DECISIONS + 5; index++) {
    const added = await desk.addDecision({ ...NEW, title: `c${index}` })
    if (added.ok) await desk.close(added.decision.id, { how: "withdrawn", at: `2026-11-30T12:${String(index).padStart(2, "0")}:00Z`, reason: "done" })
  }
  const closed = desk.data().decisions.filter((decision) => decision.closed !== undefined)
  expect(closed).toHaveLength(MAX_CLOSED_DECISIONS)
  expect(closed.some((decision) => decision.title === "c0")).toBe(false)
})

test("closed cards sort after answered ones, newest first, and survive a reload", () => {
  const sorted = sortDecisions([
    { ...card("closed-old", "blocking", "t"), closed: { how: "dismissed", at: "2026-11-30T09:00:00Z" } },
    card("done", "today", "t", { option: 0, at: "2026-11-30T08:00:00Z" }),
    { ...card("closed-new", "today", "t"), closed: { how: "withdrawn", at: "2026-11-30T10:00:00Z", reason: "Settled in Slack." } },
    card("open", "whenever", "t"),
  ])
  expect(sorted.map((decision) => decision.id)).toEqual(["open", "done", "closed-new", "closed-old"])
  const parsed = parseLeadDesk(JSON.stringify({ decisions: sorted }))
  expect(parsed.decisions.find((decision) => decision.id === "closed-new")?.closed).toEqual({ how: "withdrawn", at: "2026-11-30T10:00:00Z", reason: "Settled in Slack." })
  expect(parsed.decisions.find((decision) => decision.id === "open")?.closed).toBeUndefined()
})

test("withdraw arguments: a card id and a one-line reason up to 200 characters", () => {
  expect(checkWithdrawInput({ cardId: " d1 ", reason: "Settled\n in Slack." })).toEqual({ ok: true, input: { cardId: "d1", reason: "Settled in Slack." } })
  expect(checkWithdrawInput({ cardId: "", reason: "x" }).ok).toBe(false)
  expect(checkWithdrawInput({ cardId: "d1" }).ok).toBe(false)
  expect(checkWithdrawInput({ cardId: "d1", reason: "x".repeat(MAX_REASON + 1) }).ok).toBe(false)
  expect(checkWithdrawInput({ cardId: "x".repeat(65), reason: "x" }).ok).toBe(false)
  expect(checkWithdrawInput(null).ok).toBe(false)
})

test("what the lead and the target space read when the owner closes or answers a card", () => {
  const bare = { title: "Send the Slack draft?", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null } }
  expect(dismissText(bare)).toBe("Dismissed: Send the Slack draft?")
  expect(dismissText({ ...bare, about: { ...bare.about, agent: "electra" }, delivery: { state: "queued", at: "t" } })).toBe("Dismissed: Send the Slack draft?\nQueued for electra; it goes when electra is free.")
  const decision ={ ...card("x", "today", "t"), title: "Send it?", options: ["Send", "Hold"], about: { workspaceId: "w1", space: "web", paneId: "p1", agent: "electra", sessionId: null, pr: null } }
  expect(answerNoteText(decision, "Hold")).toBe('"Send it?": Hold. Decision recorded.')
  expect(answerNoteText({ ...decision, delivery: { state: "sent", at: "t" } }, "Hold")).toBeNull()
  expect(answerNoteText({ ...decision, delivery: { state: "queued", at: "t" } }, "Hold")).toBe('"Send it?": Hold. Queued for electra; it goes when electra is free.')
})

test("a card may carry chips and one https link; bad ones are refused, not dropped", () => {
  const chips = [{ label: "Health", text: "8.1 → 7.4", tone: "warn" }, { text: "Risk high", tone: "bad" }]
  const link = { label: "Report", url: "https://example.com/r/1" }
  expect(checkDecisionInput({ ...GOOD, chips, link })).toEqual({ ok: true, input: { ...GOOD, pick: 0, chips, link } })
  expect(checkDecisionInput({ ...GOOD, chips: [], link: null })).toEqual({ ok: true, input: { ...GOOD, pick: 0 } })
  const bad = (change: Record<string, unknown>) => checkDecisionInput({ ...GOOD, ...change }).ok
  expect(bad({ chips: "x" })).toBe(false)
  expect(bad({ chips: Array.from({ length: 7 }, () => ({ text: "a", tone: "ok" })) })).toBe(false)
  expect(bad({ chips: [{ text: "a", tone: "red" }] })).toBe(false)
  expect(bad({ chips: [{ text: "", tone: "ok" }] })).toBe(false)
  expect(bad({ chips: [{ text: "x".repeat(41), tone: "ok" }] })).toBe(false)
  expect(bad({ chips: [{ text: "a", tone: "ok", label: "y".repeat(21) }] })).toBe(false)
  expect(bad({ link: { label: "Report", url: "http://example.com" } })).toBe(false)
  expect(bad({ link: { label: "Report", url: "javascript:alert(1)" } })).toBe(false)
  expect(bad({ link: { label: "", url: "https://example.com" } })).toBe(false)
  expect(bad({ link: "https://example.com" })).toBe(false)
})

test("a repeat card takes the newest evidence; chips and link survive a reload", async () => {
  const saved: string[] = []
  let n = 0
  const desk = createMemoryLeadDesk(async (text) => void saved.push(text), undefined, () => `d${++n}`)
  await desk.addDecision({ ...NEW, chips: [{ text: "old", tone: "muted" }], link: { label: "Old", url: "https://example.com/old" } })
  await desk.addDecision({ ...NEW, chips: [{ text: "new", tone: "ok" }] })
  const [only] = desk.data().decisions
  expect(only?.chips).toEqual([{ text: "new", tone: "ok" }])
  expect(only?.link).toBeUndefined()
  await desk.addDecision({ ...NEW, link: { label: "New", url: "https://example.com/new" } })
  expect(parseLeadDesk(saved.at(-1) ?? null)).toEqual(desk.data())
  const tampered = JSON.parse(saved.at(-1) ?? "{}")
  tampered.decisions[0].link = { label: "x", url: "file:///etc/passwd" }
  expect(parseLeadDesk(JSON.stringify(tampered)).decisions[0]?.link).toBeUndefined()
})

test("an agent's card closed by the owner or the lead tells that agent; a settled one doesn't, and the delivery survives a reload", async () => {
  const about = { workspaceId: "w1", space: "api", paneId: "w1:p1", agent: "alpha", sessionId: "s1", pr: null }
  const raised = { ...card("Ship?", "today", "t"), about, raisedBy: { paneId: "w1:p1", name: "alpha" } }
  expect(tellsRaiser(raised, "dismissed")).toBe(true)
  expect(tellsRaiser(raised, "withdrawn")).toBe(true)
  expect(tellsRaiser(raised, "settled")).toBe(false)
  expect(tellsRaiser({ about }, "dismissed")).toBe(false)
  expect(agentDeliveryText({ ...raised, closed: { how: "dismissed", at: "t" } })).toBe('Decision "Ship?": dismissed by the owner — use your judgement.')
  expect(agentDeliveryText({ ...raised, closed: { how: "withdrawn", at: "t", reason: "Done already." } })).toBe('Decision "Ship?": withdrawn by the lead — use your judgement.')
  expect(agentDeliveryText({ ...raised, answer: { option: 1, at: "t" } })).toBe('Decision "Ship?": b')
  const saved: string[] = []
  const desk = createMemoryLeadDesk(async (text) => void saved.push(text), undefined, () => "d1")
  const { id: _id, at: _at, answer: _answer, ...input } = raised
  await desk.addDecision(input)
  await desk.close("d1", { how: "dismissed", at: "t" }, { state: "queued", at: "t" })
  expect(await desk.setDelivery("d1", { state: "sent", at: "t2" }, ["queued"])).toBe(true)
  expect(parseLeadDesk(saved.at(-1) ?? null).decisions[0]?.delivery).toEqual({ state: "sent", at: "t2" })
})

test("a card's question and replies are kept; older files without them load as before", async () => {
  let saved = ""
  const desk = createMemoryLeadDesk(async (text) => void (saved = text), undefined, () => "d1")
  await desk.addDecision({ ...NEW, title: "Merge it?", question: "Merge it?", replies: ["I'll merge it.", null] })
  expect(parseLeadDesk(saved).decisions[0]).toMatchObject({ title: "Merge it?", question: "Merge it?", replies: ["I'll merge it.", null] })
  const old: unknown = JSON.parse(saved)
  const stripped = JSON.stringify(old, (key, value: unknown) => (key === "question" || key === "replies" ? undefined : value))
  const loaded = parseLeadDesk(stripped).decisions[0]
  expect(loaded?.question).toBeUndefined()
  expect(loaded?.replies).toBeUndefined()
  expect(loaded && questionOf(loaded)).toBe("Merge it?")
})

const ASK: NewDecision = { ...NEW, title: "Add tests?", options: [], pick: null, raisedBy: { paneId: "w1:p1", name: "alpha" }, about: { ...NEW.about, paneId: "w1:p1", agent: "alpha" } }

test("a question with no options is kept for the lead, closed, once per question, and marked when typed", async () => {
  let n = 0
  const desk = createMemoryLeadDesk(undefined, undefined, () => `d${++n}`)
  expect(await desk.handToLead(ASK, 2)).toMatchObject({ ok: true, bumped: false, decision: { id: "d1", closed: { how: "to_lead" } } })
  expect(await desk.handToLead(ASK, 2)).toMatchObject({ ok: true, bumped: true })
  await desk.handToLead({ ...ASK, title: "Push?" }, 2)
  expect(await desk.handToLead({ ...ASK, title: "Rebase?" }, 2)).toEqual({ ok: false, error: "too_many_for_agent" })
  expect(desk.data().decisions.filter(waitsForLead).map((decision) => decision.id)).toEqual(["d1", "d2"])
  await desk.markLeadTold(["d1"], "2026-12-01T10:00:00Z")
  expect(desk.data().decisions.filter(waitsForLead).map((decision) => decision.id)).toEqual(["d2"])
  await desk.markLeadTold(["d1"], null)
  expect(desk.data().decisions.filter(waitsForLead)).toHaveLength(2)
  // The owner can't answer or dismiss it; it may only settle.
  expect(await desk.answer("d1", null, "t", "Yes")).toEqual({ ok: false, error: "closed" })
  expect(await desk.close("d1", { how: "dismissed", at: "t" })).toEqual({ ok: false, error: "closed" })
  expect(await desk.close("d1", { how: "settled", at: "t", reason: "the agent ended" })).toMatchObject({ ok: true })
})

test("on load, an open card without options closes and waits for the lead; answered ones stay", () => {
  const raw = JSON.stringify({ decisions: [
    { ...ASK, id: "open", at: "2026-11-30T09:00:00Z", answer: null },
    { ...ASK, id: "typed", title: "Done?", at: "2026-11-30T09:00:00Z", answer: { option: null, text: "Yes", at: "t" } },
    { ...NEW, id: "pick", at: "2026-11-30T09:00:00Z", answer: null },
  ] })
  const loaded = parseLeadDesk(raw, () => Date.parse("2026-12-01T08:00:00Z")).decisions
  expect(loaded.find((decision) => decision.id === "open")?.closed).toEqual({ how: "to_lead", at: "2026-12-01T08:00:00.000Z", reason: "no options" })
  expect(loaded.filter(waitsForLead).map((decision) => decision.id)).toEqual(["open"])
  expect(loaded.find((decision) => decision.id === "typed")?.closed).toBeUndefined()
  expect(loaded.find((decision) => decision.id === "pick")?.closed).toBeUndefined()
  // Once typed in, a reload keeps the mark: it never goes twice.
  const told = parseLeadDesk(JSON.stringify({ decisions: loaded.map((decision) => ({ ...decision, leadTold: "2026-12-01T08:01:00Z" })) }))
  expect(told.decisions.filter(waitsForLead)).toEqual([])
})

test("an old lead-desk.json keeps the lead's saved id and pane after an update", () => {
  const old = JSON.stringify({ workspaceId: "w9", personId: "abc123abc123", paneId: "w9:p1", paused: true, decisions: [], started: [], held: [] })
  expect(parseLeadDesk(old)).toMatchObject({ workspaceId: "w9", personId: "abc123abc123", paneId: "w9:p1", paused: true })
})

test("discussedCard finds the open card an Other… message is about, only with words after the prefix", () => {
  const card = (id: string, title: string, more: Partial<Decision> = {}) => ({ id, title, answer: null, ...more }) as Pick<Decision, "id" | "title" | "question" | "answer" | "closed">
  const cards = [card("a", "Push?"), card("b", "Push? Now"), card("c", "Done?", { answer: { option: 0, at: "t" } })]
  expect(aboutCardPrefix("Run  the\ntest?")).toBe("About Run the test?: ")
  expect(discussedCard(cards, "About Push?: hold on")?.id).toBe("a")
  expect(discussedCard(cards, "About Push? Now: hold on")?.id).toBe("b")
  expect(discussedCard(cards, "About Push?:   ")).toBeNull()
  expect(discussedCard(cards, "About Done?: yes")).toBeNull()
  expect(discussedCard(cards, "Push? hold on")).toBeNull()
})

// Card sets
const SET = { title: "Release", raisedBy: { paneId: "w1:p1", name: "alpha" }, about: ASK.about, recipients: [{ about: ASK.about, name: "alpha" }] }
const QS: NewDecision[] = [{ ...NEW, title: "One?" }, { ...NEW, title: "Two?" }, { ...NEW, title: "Three?" }]

async function setDesk() {
  let saved = ""
  let n = 0
  const desk = createMemoryLeadDesk(async (text) => void (saved = text), undefined, () => `d${++n}`)
  const added = await desk.addSet(SET, QS)
  return { desk, added, saved: () => saved }
}

test("a set holds its cards in order and counts as one open card", async () => {
  const { desk, added } = await setDesk()
  expect(added.ok && added.decisions.map((card) => card.setId)).toEqual([added.ok ? added.set.id : "", added.ok ? added.set.id : "", added.ok ? added.set.id : ""])
  const perAgent = await desk.addDecision(ASK, 2)
  expect(perAgent.ok).toBe(true)
  expect((await desk.addDecision({ ...ASK, title: "Other?" }, 2)).ok).toBe(false)
})

test("a draft keeps the card open, sends nothing, and survives a restart", async () => {
  const { desk, added, saved } = await setDesk()
  if (!added.ok) throw new Error("no set")
  const [first, second] = added.decisions
  if (!first || !second) throw new Error("no cards")
  expect((await desk.setDraft(added.set.id, first.id, { option: 1, shown: "No", at: "t1" })).ok).toBe(true)
  expect((await desk.setDraft(added.set.id, second.id, { option: null, shown: "Typed answer", at: "t2" })).ok).toBe(true)
  // Changing a draft is fine.
  await desk.setDraft(added.set.id, first.id, { option: 0, shown: "Yes", at: "t3" })
  const card = desk.data().decisions.find((one) => one.id === first.id)
  expect(card?.answer).toBeNull()
  expect(card?.draft).toMatchObject({ option: 0 })
  expect(desk.data().decisions.some((one) => one.delivery !== undefined)).toBe(false)
  // Reopened from the file: drafts and the set are intact.
  const again = createMemoryLeadDesk(undefined, parseLeadDesk(saved()))
  expect(again.data()).toEqual(desk.data())
  expect(again.data().decisions.find((one) => one.id === second.id)?.draft).toMatchObject({ option: null, text: "Typed answer" })
  expect(again.data().sets[0]?.id).toBe(added.set.id)
})

test("a text-only draft is saved, survives a restart, and is what sending the set answers", async () => {
  const { desk, added, saved } = await setDesk()
  if (!added.ok) throw new Error("no set")
  const [first] = added.decisions
  if (!first) throw new Error("no cards")
  expect((await desk.setDraft(added.set.id, first.id, { option: null, shown: "Neither, use B", at: "t1" })).ok).toBe(true)
  const again = createMemoryLeadDesk(async () => undefined, parseLeadDesk(saved()))
  expect(again.data().decisions.find((one) => one.id === first.id)?.draft).toEqual({ option: null, text: "Neither, use B", at: "t1" })
  const sent = await again.submitSet(added.set.id, { at: "t2", early: true, deliveries: {} })
  expect(sent.ok).toBe(true)
  expect(again.data().decisions.find((one) => one.id === first.id)?.answer).toMatchObject({ option: null, text: "Neither, use B", at: "t2" })
  expect(again.data().sets[0]?.recap).toContain("Neither, use B")
})

test("clearing a typed answer takes the draft off: it stays off after a restart and the question is sent as unanswered", async () => {
  const { desk, added, saved } = await setDesk()
  if (!added.ok) throw new Error("no set")
  const [first, second] = added.decisions
  if (!first || !second) throw new Error("no cards")
  await desk.setDraft(added.set.id, first.id, { option: null, shown: "Neither", at: "t1" })
  await desk.setDraft(added.set.id, second.id, { option: 1, shown: "No", at: "t1" })
  expect((await desk.setDraft(added.set.id, first.id, { option: null, shown: "", at: "t2", clear: true })).ok).toBe(true)
  // Again: nothing there, still fine.
  expect((await desk.setDraft(added.set.id, first.id, { option: null, shown: "", at: "t3", clear: true })).ok).toBe(true)
  expect(desk.data().decisions.find((one) => one.id === first.id)?.draft).toBeUndefined()
  expect(desk.data().decisions.find((one) => one.id === second.id)?.draft).toMatchObject({ option: 1 })
  const again = createMemoryLeadDesk(async () => undefined, parseLeadDesk(saved()))
  expect(again.data().decisions.find((one) => one.id === first.id)?.draft).toBeUndefined()
  expect(await again.submitSet(added.set.id, { at: "t4", early: false, deliveries: {} })).toMatchObject({ ok: false, error: "unanswered" })
  const sent = await again.submitSet(added.set.id, { at: "t4", early: true, deliveries: {} })
  expect(sent.ok).toBe(true)
  expect(again.data().decisions.find((one) => one.id === first.id)?.closed).toMatchObject({ reason: "unanswered" })
  expect(again.data().decisions.find((one) => one.id === first.id)?.answer).toBeNull()
  expect(again.data().sets[0]?.recap).toContain("→ unanswered")
  // Refused once sent.
  expect(await again.setDraft(added.set.id, first.id, { option: null, shown: "", at: "t5", clear: true })).toMatchObject({ ok: false, error: "submitted" })
})

test("a set card can't be answered on its own", async () => {
  const { desk, added } = await setDesk()
  if (!added.ok) throw new Error("no set")
  expect(await desk.answer(added.decisions[0]?.id ?? "", 0, "t", "Yes")).toMatchObject({ ok: false, error: "in_set" })
})

test("sending a set: drafts become answers, the rest close as unanswered, once", async () => {
  const { desk, added } = await setDesk()
  if (!added.ok) throw new Error("no set")
  const [first, second] = added.decisions
  if (!first || !second) throw new Error("no cards")
  await desk.setDraft(added.set.id, first.id, { option: 0, shown: "Yes", at: "t1" })
  await desk.setDraft(added.set.id, second.id, { option: 1, shown: "No", at: "t1" })
  const refused = await desk.submitSet(added.set.id, { at: "t2", early: false, deliveries: {} })
  expect(refused).toEqual({ ok: false, error: "unanswered", unanswered: 1 })
  const sent = await desk.submitSet(added.set.id, { at: "t2", early: true, deliveries: { "w1:p1": { state: "sending", at: "t2" } } })
  expect(sent.ok).toBe(true)
  const cards = desk.data().decisions
  expect(cards.map((card) => card.answer?.option ?? null)).toEqual([0, 1, null])
  expect(cards[2]?.closed).toMatchObject({ how: "settled", reason: "unanswered" })
  expect(desk.data().sets[0]).toMatchObject({ submitted: { at: "t2", early: true } })
  expect(desk.data().sets[0]?.recap).toContain("(2 of 3 answered)")
  expect(desk.data().sets[0]?.recipients[0]?.delivery).toMatchObject({ state: "sending" })
  expect(await desk.submitSet(added.set.id, { at: "t3", early: true, deliveries: {} })).toMatchObject({ ok: false, error: "submitted" })
  expect(await desk.setDraft(added.set.id, first.id, { option: 1, shown: "No", at: "t4" })).toMatchObject({ ok: false })
})

test("a set that is not listed by a good set drops its cards' setId", () => {
  const tampered = { decisions: [{ ...card("x", "today", "t"), setId: "nope" }], sets: [{ nonsense: true }] }
  const parsed = parseLeadDesk(JSON.stringify(tampered))
  expect(parsed.sets).toEqual([])
  expect(parsed.decisions[0]?.setId).toBeUndefined()
  expect(parseLeadDesk(JSON.stringify({ decisions: [card("x", "today", "t")] })).sets).toEqual([])
})

test("a repeat of a question in an open set is found and its agent merged; distinct is the caller's choice", async () => {
  const { desk } = await setDesk()
  const other = { about: { ...ASK.about, paneId: "w1:p2", agent: "beta" }, name: "beta" }
  const found = await desk.refuseDuplicate(["One?"], "w1", other)
  expect(found).toMatchObject({ cardId: "d2", merged: true })
  expect(desk.data().sets[0]?.recipients.map((one) => one.name)).toEqual(["alpha", "beta"])
  expect(await desk.refuseDuplicate(["Something else entirely?"], "w1", other)).toBeNull()
})
