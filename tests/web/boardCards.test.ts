import { INITIALS_CHOICE } from "../../src/shared/avatars.js"
import { expect, test } from "vitest"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { boardCards, replyPlaceholder, type BoardInput } from "../../web/src/boardCards.js"

const NOW = new Date(2026, 10, 25, 15, 0).getTime()
const MIN = 60_000
const NO_ACKS: ReadonlySet<string> = new Set()

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    paneId: "w1:p1",
    tabId: "w1:t1",
    workspaceId: "w1",
    name: "alpha",
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "C:/work/shop",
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

const SPACES: Space[] = [
  { id: "w1", label: "shop", homeFolder: null, homeLabel: null, topic: "", links: [] },
  { id: "w2", label: "docs", homeFolder: null, homeLabel: null, topic: "", links: [] },
]

function at(minutesAgo: number): string {
  return new Date(NOW - minutesAgo * MIN).toISOString()
}

function base(id: string, minutesAgo: number, paneId: string) {
  return { id, paneId, workspaceId: paneId.split(":")[0], agentName: "x", agentType: "claude", at: at(minutesAgo) }
}

function prompt(id: string, minutesAgo: number, text = "go", paneId = "w1:p1"): Message {
  return { ...base(id, minutesAgo, paneId), kind: "prompt", text, queued: false }
}

function reply(id: string, minutesAgo: number, text: string, paneId = "w1:p1"): Message {
  return { ...base(id, minutesAgo, paneId), kind: "reply", text, transcriptPath: "" }
}

function blocked(id: string, minutesAgo: number, paneId = "w1:p1"): Message {
  return { ...base(id, minutesAgo, paneId), kind: "blocked" }
}

function input(agents: Agent[], messages: Message[], acknowledged = NO_ACKS): BoardInput {
  return { agents, spaces: SPACES, messages, acknowledged, now: NOW }
}

test("a question, a blocked agent and a permission wait go in Needs you", () => {
  const cards = boardCards(
    input(
      [agent(), agent({ paneId: "w1:p2", name: "beta", status: "blocked" }), agent({ paneId: "w2:p3", workspaceId: "w2", name: "gamma" })],
      [reply("r1", 5, "Ship it?"), blocked("b1", 3, "w2:p3")],
    ),
  )
  expect(cards.map((card) => [card.name, card.column])).toEqual([
    ["alpha", "needs"],
    ["beta", "needs"],
    ["gamma", "needs"],
  ])
})

test("a question I gave a ✅ no longer needs me", () => {
  const [card] = boardCards(input([agent()], [reply("r1", 5, "Ship it?")], new Set(["r1"])))
  expect(card.column).toBe("done")
})

test("working agents and agents with running helpers go in Working", () => {
  const cards = boardCards(input([agent({ status: "working" }), agent({ paneId: "w1:p2", name: "beta", subagents: ["Explore", "Explore"] })], []))
  expect(cards.map((card) => card.column)).toEqual(["working", "working"])
  expect(cards[1].helpers).toBe("2 sub-agents")
  expect(cards[0].helpers).toBeNull()
})

test("idle agents and agents closed today go in Done, older closed ones are left out", () => {
  const cards = boardCards(
    input(
      [agent(), agent({ paneId: "w1:p2", name: "beta", gone: true, tabId: "" }), agent({ paneId: "w1:p3", name: "old", gone: true, tabId: "" })],
      [reply("r1", 10, "Done."), reply("r2", 20, "Merged.", "w1:p2"), reply("r3", 24 * 60, "Bye.", "w1:p3")],
    ),
  )
  expect(cards.map((card) => [card.name, card.column, card.closed])).toEqual([
    ["alpha", "done", false],
    ["beta", "done", true],
  ])
})

test("agents of a space that is not open are left out", () => {
  expect(boardCards(input([agent({ paneId: "w9:p1", workspaceId: "w9" })], []))).toEqual([])
})

test("a card says how long since the last message, and its space", () => {
  const [card] = boardCards(input([agent({ status: "working" })], [prompt("p1", 12)]))
  expect(card.since).toBe("12 min")
  expect(card.space).toBe("shop")
  expect(card.spaceId).toBe("w1")
  const [quiet] = boardCards(input([agent()], []))
  expect(quiet.since).toBeNull()
})

test("the summary is the reply's last line, my own prompt, or the blocked wait", () => {
  const long = `${"word ".repeat(60)}end?`
  const cards = boardCards(
    input(
      [agent(), agent({ paneId: "w1:p2", name: "beta", status: "working" }), agent({ paneId: "w1:p3", name: "gamma" })],
      [reply("r1", 5, `First line\n${long}`), prompt("p1", 3, "Fix the build\nand more", "w1:p2"), blocked("b1", 2, "w1:p3")],
    ),
  )
  const byName = new Map(cards.map((card) => [card.name, card.summary]))
  expect(byName.get("alpha")?.endsWith("…")).toBe(true)
  expect(byName.get("alpha")?.startsWith("word")).toBe(true)
  expect(byName.get("beta")).toBe("You: Fix the build")
  expect(byName.get("gamma")).toBe("Waiting for your permission or answer")
})

test("a prompt the lead sent is summed up under the lead's name", () => {
  const fromLead: Message = { ...prompt("p1", 3, "Rebase on main\nthen push"), lead: "Got6" } as Message
  const [card] = boardCards(input([agent({ status: "working" })], [fromLead]))
  expect(card.summary).toBe("Got6: Rebase on main")
})

test("a card has the PR link only when the server built one", () => {
  const pr = { number: 7, title: "Fix", url: "https://github.com/acme/shop/pull/7", isDraft: false }
  const [withPr] = boardCards(input([agent({ folder: { repo: "shop", branch: "fix", isWorktree: false }, pr })], []))
  expect(withPr.pr).toEqual({ label: "PR #7", url: pr.url, title: "Fix" })
  const [noPr] = boardCards(input([agent({ folder: { repo: "shop", branch: "fix", isWorktree: false }, pr: null })], []))
  expect(noPr.pr).toBeNull()
})

test("a space with no repo shows no PR on its cards", () => {
  const pr = { number: 7, title: "Fix", url: "https://github.com/acme/shop/pull/7", isDraft: false }
  const folder = { repo: "shop", branch: "fix", isWorktree: false }
  const noRepo: Space = { id: "w1", label: "notes", homeFolder: null, homeLabel: null, topic: "", links: [], folderSpace: true }
  const withText = [reply("r1", 1, "Opened https://github.com/acme/shop/pull/9")]
  const [card] = boardCards({ ...input([agent({ folder, pr })], withText), spaces: [noRepo] })
  expect(card.pr).toBeNull()
  const [kept] = boardCards({ ...input([agent({ folder, pr })], withText), spaces: [{ ...noRepo, folderSpace: undefined }] })
  expect(kept.pr).toEqual({ label: "PR #7", url: pr.url, title: "Fix" })
})

test("an agent that never replies: working stays in Working", () => {
  const [card] = boardCards(input([agent({ agentType: "gemini", status: "working" })], []))
  expect(card.column).toBe("working")
})

test("an agent that never replies still goes in Needs you when blocked", () => {
  const [card] = boardCards(input([agent({ agentType: "gemini", status: "blocked" })], []))
  expect(card.column).toBe("needs")
})

test("a card shows a GitHub PR from the agent's latest replies", () => {
  const [card] = boardCards(
    input([agent()], [reply("r1", 30, "PR's up: https://github.com/acme/shop/pull/12/files."), prompt("p1", 20), reply("r2", 10, "Done.")]),
  )
  expect(card.pr).toEqual({ label: "PR #12", url: "https://github.com/acme/shop/pull/12", title: "https://github.com/acme/shop/pull/12" })
})

test("the newest PR in the replies wins, and the server's PR wins over both", () => {
  const messages = [reply("r1", 30, "https://github.com/acme/shop/pull/12"), reply("r2", 10, "Now https://github.com/acme/shop/pull/13")]
  expect(boardCards(input([agent()], messages))[0].pr?.label).toBe("PR #13")
  const pr = { number: 7, title: "Fix", url: "https://github.com/acme/shop/pull/7", isDraft: true }
  const [server] = boardCards(input([agent({ folder: { repo: "shop", branch: "fix", isWorktree: false }, pr })], messages))
  expect(server.pr?.label).toBe("PR #7 (draft)")
})

test("only strict GitHub PR links from replies are used", () => {
  const messages = [
    reply("r1", 30, "https://git.example.org/acme/shop/pull/4 and https://github.com/acme/shop/issues/5"),
    prompt("p1", 10, "see https://github.com/acme/shop/pull/6"),
  ]
  expect(boardCards(input([agent()], messages))[0].pr).toBeNull()
})

const USAGE = { contextPercent: 42.4, contextSize: 200_000, contextCompactAt: null, at: NOW }

test("a working card shows the context fill when the agent reported it", () => {
  const [card] = boardCards(input([agent({ status: "working", usage: USAGE })], []))
  expect(card.context).toEqual({ percent: 42.4, label: "Context 42%" })
})

test("no context strip without a reading, or outside Working", () => {
  const [unknown] = boardCards(input([agent({ status: "working", usage: { ...USAGE, contextPercent: null } })], []))
  expect(unknown.context).toBeNull()
  const [idle] = boardCards(input([agent({ usage: USAGE })], []))
  expect(idle.context).toBeNull()
})

test("the context fill stays between 0 and 100", () => {
  const [card] = boardCards(input([agent({ status: "working", usage: { ...USAGE, contextPercent: 130 } })], []))
  expect(card.context?.percent).toBe(100)
})

test("a card carries the model when known", () => {
  const [card] = boardCards(input([agent({ model: "Opus 5.5" })], []))
  expect(card.model).toBe("Opus 5.5")
  expect(boardCards(input([agent()], []))[0].model).toBeNull()
})

test("the drawer's message box asks to reply to the agent", () => {
  expect(replyPlaceholder("alpha")).toBe("Reply to alpha")
})

test("a PR from older replies is not shown", () => {
  const messages = [reply("r0", 60, "https://github.com/acme/shop/pull/3"), ...[1, 2, 3, 4, 5].map((n) => reply(`r${n}`, 50 - n, "ok"))]
  expect(boardCards(input([agent()], messages))[0].pr).toBeNull()
})

test("a card carries the agent's avatar so the board can show its face", () => {
  const picked = boardCards(input([agent({ avatar: INITIALS_CHOICE })], []))[0]
  expect(picked.avatar).toBe(INITIALS_CHOICE)
  expect(boardCards(input([agent({ avatar: null })], []))[0].avatar).toBeNull()
})
