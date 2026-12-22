import { expect, test } from "vitest"
import { buildWaitNote, commentLines, lastAskOf, waitReason, type WaitNoteInput } from "../../src/server/handover/waitNote.js"
import { readGitFacts, readPrFacts } from "../../src/server/handover/waitNoteRead.js"
import { notebookFromReply } from "../../src/server/handover/handoverText.js"
import { parsePrFacts } from "../../src/server/prs/prFacts.js"
import type { PrFacts } from "../../src/shared/prWatch.js"
import { prUrlsIn } from "../../src/shared/prWatch.js"
import type { Message } from "../../src/shared/types.js"

const base = { paneId: "p1", workspaceId: "w1", agentName: "alpha", agentType: "claude" }
const prompt = (text: string, at: string, extra: object = {}): Message => ({ ...base, id: `m-${at}`, at, kind: "prompt", text, queued: false, ...extra }) as Message
const reply = (text: string, at: string, extra: object = {}): Message => ({ ...base, id: `r-${at}`, at, kind: "reply", text, transcriptPath: "", ...extra }) as Message

test("waiting: a reply that says it still runs, or an open ask; anything else is not clear", () => {
  const running = [prompt("Fix it", "1"), reply("Pushed; CI runs.\n(running)", "2")]
  expect(waitReason({ messages: running, paneId: "p1", asks: false, incoming: false })).toBe("running")
  expect(waitReason({ messages: [prompt("Fix it", "1"), reply("Which name?", "2")], paneId: "p1", asks: true, incoming: false })).toBe("owner")
  // Mid-work: its turn ended with no marker and nothing open.
  expect(waitReason({ messages: [prompt("Fix it", "1"), reply("Halfway, carrying on.", "2")], paneId: "p1", asks: false, incoming: false })).toBeNull()
  // Something was sent to it since its reply.
  expect(waitReason({ messages: [...running, prompt("Also the docs", "3")], paneId: "p1", asks: false, incoming: false })).toBeNull()
  // A message waits to go to it.
  expect(waitReason({ messages: running, paneId: "p1", asks: true, incoming: true })).toBeNull()
  // A reply written while helpers still ran.
  expect(waitReason({ messages: [prompt("Fix it", "1"), reply("CI runs.\n(running)", "2", { interim: true })], paneId: "p1", asks: false, incoming: false })).toBeNull()
  expect(waitReason({ messages: [], paneId: "p1", asks: true, incoming: false })).toBeNull()
})

test("the last ask is the lead's or the owner's, not Got6's own", () => {
  const messages = [prompt("Ship #3", "1"), prompt("Continue with your next step.", "2", { watchdog: true }), prompt("Your session ends", "3", { system: true })]
  expect(lastAskOf(messages, "p1")).toBe("Ship #3")
})

const facts = (notes: PrFacts["notes"]): PrFacts => ({ number: 7, state: "open", draft: false, mergeable: "mergeable", review: "", checks: [{ name: "build", result: "running" }, { name: "lint", result: "pass" }], notes, reviews: [], requested: [] })

test("comments: a thread reply or a later post of ours marks it replied; ours are listed apart", () => {
  const posted = new Set(["discussion_r11", "issuecomment-21"])
  const lines = commentLines(
    facts([
      { who: "george", text: "Rename this", at: 1, ref: "discussion_r10" },
      { who: "ana", text: "Add a test too", at: 2, ref: "issuecomment-20" },
      { who: "george", text: "And the docs?", at: 5, ref: "issuecomment-22" },
      { who: "bot", text: "Done", at: 3, ref: "discussion_r11", replyTo: "discussion_r10" },
      { who: "bot", text: "Added", at: 4, ref: "issuecomment-21" },
    ]),
    (ref) => posted.has(ref),
  )
  expect(lines[0]).toMatch(/george \(discussion_r10\): "Rename this" — already replied \(discussion_r11\); do not reply again/)
  expect(lines[1]).toMatch(/ana \(issuecomment-20\): "Add a test too" — already replied \(issuecomment-21\)/)
  expect(lines[2]).toMatch(/george \(issuecomment-22\): "And the docs\?" — no reply from you yet/)
  expect(lines.slice(3)).toEqual([expect.stringContaining("you posted discussion_r11 in reply to discussion_r10"), expect.stringContaining("you posted issuecomment-21")])
})

test("the note has the plan, git, each PR's state, checks and replies, what it waits for and the last ask", () => {
  const input: WaitNoteInput = {
    reason: "running",
    steps: [
      { text: "Fix the parser", state: "done" },
      { text: "Wait for CI", state: "now" },
      { text: "Merge", state: "open" },
    ],
    git: { branch: "fix/parser", head: "abc1234 Fix the parser", uncommitted: [" M notes.md"], unpushed: 0 },
    prs: [{ url: "https://github.com/o/r/pull/7", facts: facts([{ who: "george", text: "Rename this", at: 1, ref: "discussion_r10" }, { who: "me", text: "Done", at: 2, ref: "discussion_r11", replyTo: "discussion_r10" }]) }, { url: "https://github.com/o/r/pull/8", facts: null }],
    posted: (ref) => ref === "discussion_r11",
    lastAsk: "Fix the parser and merge when green.",
    lastReply: "Replied to george; CI runs.",
  }
  const note = buildWaitNote(input)
  expect(note).toContain("Waiting for a CI run or job")
  expect(note).toContain("- [x] Fix the parser\n- [>] Wait for CI\n- [ ] Merge")
  expect(note).toContain("Branch: fix/parser, head abc1234 Fix the parser, 0 unpushed commits")
  expect(note).toContain("Uncommitted:\n   M notes.md")
  expect(note).toContain("https://github.com/o/r/pull/7: pr: open #7, mergeable, review none, ci pending 1/2")
  expect(note).toContain("already replied (discussion_r11); do not reply again")
  expect(note).toContain("https://github.com/o/r/pull/8: could not be read")
  expect(note).toContain("> Fix the parser and merge when green.")
  expect(note).toContain("> Replied to george; CI runs.")
  // It reads as a notebook, not an odd reply.
  expect(notebookFromReply(note)?.odd).toBe(false)
})

test("gh's comment urls and inline ids become refs", () => {
  const view = JSON.stringify({ number: 7, state: "OPEN", comments: [{ author: { login: "ana" }, body: "Hi", createdAt: "2026-12-01T00:00:00Z", url: "https://github.com/o/r/pull/7#issuecomment-20" }], reviews: [] })
  const inline = JSON.stringify([{ id: 11, in_reply_to_id: 10, user: { login: "me" }, body: "Done", created_at: "2026-12-01T00:01:00Z" }])
  expect(parsePrFacts(view, inline)?.notes).toEqual([
    { who: "ana", text: "Hi", at: Date.parse("2026-12-01T00:00:00Z"), ref: "issuecomment-20" },
    { who: "me", text: "Done", at: Date.parse("2026-12-01T00:01:00Z"), ref: "discussion_r11", replyTo: "discussion_r10" },
  ])
})

test("git and PR reads: failures are left out, never thrown", async () => {
  const git = async (_cwd: string, args: string[]) => {
    const out: Record<string, string> = { "rev-parse": "main\n", log: "abc1234 Subject\n", status: " M a.ts\n?? b.ts\n" }
    const stdout = out[args[0] as string]
    return stdout === undefined ? { code: 128, stdout: "", stderr: "no upstream" } : { code: 0, stdout, stderr: "" }
  }
  expect(await readGitFacts(git, "/w")).toEqual({ branch: "main", head: "abc1234 Subject", uncommitted: [" M a.ts", "?? b.ts"], unpushed: null })
  expect(await readGitFacts(async () => ({ code: 128, stdout: "", stderr: "" }), "/w")).toBeNull()
  const prs = await readPrFacts(["https://github.com/o/r/pull/7", "nonsense"], async () => {
    throw new Error("gh down")
  })
  expect(prs).toEqual([{ url: "https://github.com/o/r/pull/7", facts: null }, { url: "nonsense", facts: null }])
  expect(prUrlsIn("see https://github.com/o/r/pull/7 and https://github.com/o/r/pull/7#x")).toEqual(["https://github.com/o/r/pull/7"])
})
