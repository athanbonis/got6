import { expect, test } from "vitest"
import { isAppState, isMessage, isMessagePage, isStoredLeadReaction, isStoredNote, isStoredReaction } from "../../src/shared/guards.js"

function state(space: Record<string, unknown>) {
  return { engineUp: true, spaces: [space], agents: [], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
}

test("a space needs a home folder and label, each a string or null", () => {
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: "C:/a", homeLabel: "a · main", topic: "", links: [] }))).toBe(true)
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "", links: [] }))).toBe(true)
  expect(isAppState(state({ id: "w1", label: "a" }))).toBe(false)
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: 5, homeLabel: null, topic: "", links: [] }))).toBe(false)
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "t", links: [{ label: "", url: "https://example.com/" }] }))).toBe(true)
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, links: [] }))).toBe(false)
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "", links: [], emoji: "🚀" }))).toBe(true)
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "", links: [], emoji: 5 }))).toBe(false)
  expect(isAppState(state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "", links: [{ url: 5 }] }))).toBe(false)
})

const BASE = { id: "m1", workspaceId: "w1", paneId: "w1:p1", agentName: "a", agentType: "claude", at: "2026-01-01T00:00:00Z" }

test("prompts and replies take an optional string replyTo", () => {
  expect(isMessage({ ...BASE, kind: "prompt", text: "x", queued: false })).toBe(true)
  expect(isMessage({ ...BASE, kind: "prompt", text: "x", queued: false, replyTo: "m0" })).toBe(true)
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "", replyTo: "m0" })).toBe(true)
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "", replyTo: null })).toBe(false)
  expect(isMessage({ ...BASE, kind: "prompt", text: "x", queued: false, replyTo: 3 })).toBe(false)
})

test("app state carries unread counts, read state and where its history starts", () => {
  const ok = state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "", links: [] })
  expect(isAppState({ ...ok, unread: { w1: 3 }, readState: { w1: "2026-01-01T00:00:00.000Z" }, readCutoff: "t", history: { all: "t", spaces: { w1: "t" } } })).toBe(true)
  expect(isAppState({ ...ok, unread: { w1: -1 } })).toBe(false)
  expect(isAppState({ ...ok, readState: { w1: 5 } })).toBe(false)
  expect(isAppState({ ...ok, readCutoff: undefined })).toBe(false)
  expect(isAppState({ ...ok, history: { all: null } })).toBe(false)
  expect(isMessagePage({ messages: [], more: false })).toBe(true)
  expect(isMessagePage({ messages: [{ id: "x" }], more: false })).toBe(false)
})

test("app state carries reactions with a known emoji", () => {
  const ok = { engineUp: true, spaces: [], agents: [], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [{ messageId: "m1", emoji: "👍", at: "t" }], leadReactions: [{ messageId: "m2", emoji: "👀", at: "t" }], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, reactions: [{ messageId: "m1", emoji: "🎉", at: "t" }] })).toBe(false)
  expect(isAppState({ ...ok, reactions: undefined })).toBe(false)
  expect(isStoredReaction({ kind: "reaction", id: "r", messageId: "m1", emoji: "✅", at: "t" })).toBe(true)
  expect(isStoredReaction({ kind: "reaction", id: "r", messageId: "m1", emoji: "x", at: "t" })).toBe(false)
  // The lead's: its own emojis, its own line kind.
  expect(isAppState({ ...ok, leadReactions: [{ messageId: "m2", emoji: "🎉", at: "t" }] })).toBe(false)
  expect(isAppState({ ...ok, leadReactions: undefined })).toBe(false)
  expect(isStoredLeadReaction({ kind: "lead_reaction", id: "r", messageId: "m1", emoji: "👀", at: "t" })).toBe(true)
  expect(isStoredLeadReaction({ kind: "reaction", id: "r", messageId: "m1", emoji: "👀", at: "t" })).toBe(false)
  expect(isStoredReaction({ kind: "lead_reaction", id: "r", messageId: "m1", emoji: "👍", at: "t" })).toBe(false)
})

test("app state carries my display name as a string", () => {
  const ok = state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "", links: [] })
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, me: undefined })).toBe(false)
  expect(isAppState({ ...ok, me: {} })).toBe(false)
  expect(isAppState({ ...ok, me: { displayName: 5 } })).toBe(false)
})

test("an agent with the usual fields is a valid state", () => {
  const agent = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "a", agentType: "claude", status: "idle", sessionId: null, cwd: "", managed: false, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null }
  const ok = { engineUp: true, spaces: [], agents: [agent], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
  expect(isAppState(ok)).toBe(true)
})

test("an agent's folder is left out, null or a repo with a nullable branch", () => {
  const agent = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "a", agentType: "claude", status: "idle", sessionId: null, cwd: "", managed: false, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null }
  const ok = { engineUp: true, spaces: [], agents: [agent], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
  const withFolder = (folder: unknown) => ({ ...ok, agents: [{ ...agent, folder }] })
  expect(isAppState(withFolder(null))).toBe(true)
  expect(isAppState(withFolder({ repo: "shop", branch: null, isWorktree: true }))).toBe(true)
  expect(isAppState(withFolder({ repo: "shop", branch: 1, isWorktree: false }))).toBe(false)
  expect(isAppState(withFolder("shop"))).toBe(false)
})

test("an agent's usage is null or numbers with nullable context fields", () => {
  const agent = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "a", agentType: "claude", status: "idle", sessionId: null, cwd: "", managed: false, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null }
  const ok = { engineUp: true, spaces: [], agents: [agent], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
  const withUsage = (usage: unknown) => ({ ...ok, agents: [{ ...agent, usage }] })
  expect(isAppState(ok)).toBe(true)
  const usage = { contextPercent: 62, contextSize: 200000, contextCompactAt: 80, at: 1 }
  expect(isAppState(withUsage(usage))).toBe(true)
  expect(isAppState(withUsage({ ...usage, contextPercent: null, contextSize: null, contextCompactAt: null }))).toBe(true)
  expect(isAppState(withUsage({ ...usage, contextCompactAt: "80" }))).toBe(false)
  expect(isAppState(withUsage(undefined))).toBe(false)
  expect(isAppState(withUsage({ contextPercent: "62", contextSize: null, at: 1 }))).toBe(false)
  expect(isAppState(withUsage({ contextPercent: 62, contextSize: null }))).toBe(false)
})

test("app state carries account usage and usage alerts", () => {
  const ok = { engineUp: true, spaces: [], agents: [], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
  const account = { fiveHour: { percent: 40, resetsAt: 2 }, sevenDay: null, at: 1, owner: "Claude", problem: null }
  const context = { id: "u1", kind: "context", paneId: "w1:p1", workspaceId: "w1", agentName: "a", threshold: 80, at: 1 }
  const limit = { id: "u2", kind: "limit", window: "sevenDay", threshold: 95, at: 1 }
  expect(isAppState({ ...ok, accounts: [account, { ...account, owner: "Other", problem: "Sign in again" }], alerts: [context, limit] })).toBe(true)
  expect(isAppState({ ...ok, accounts: undefined })).toBe(false)
  expect(isAppState({ ...ok, alerts: undefined })).toBe(false)
  expect(isAppState({ ...ok, accounts: [{ ...account, fiveHour: { percent: 40 } }] })).toBe(false)
  expect(isAppState({ ...ok, accounts: [{ fiveHour: null, sevenDay: null }] })).toBe(false)
  expect(isAppState({ ...ok, accounts: [{ ...account, owner: undefined }] })).toBe(false)
  expect(isAppState({ ...ok, accounts: [{ ...account, problem: undefined }] })).toBe(false)
  expect(isAppState({ ...ok, alerts: [{ ...limit, window: "monthly" }] })).toBe(false)
  expect(isAppState({ ...ok, alerts: [{ ...context, agentName: undefined }] })).toBe(false)
  expect(isAppState({ ...ok, alerts: [{ ...context, kind: "other" }] })).toBe(false)
})

test("a reply may carry the session that wrote it; older lines without one stay valid", () => {
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "", sessionId: "s-1" })).toBe(true)
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "" })).toBe(true)
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "", sessionId: 5 })).toBe(false)
})

test("a reply may be marked interim; older lines without the mark stay valid", () => {
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "", interim: true })).toBe(true)
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "", interim: false })).toBe(true)
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "" })).toBe(true)
  expect(isMessage({ ...BASE, kind: "reply", text: "x", transcriptPath: "", interim: "yes" })).toBe(false)
})

test("an agent carries its delegate switch", () => {
  const agent = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "a", agentType: "claude", status: "idle", sessionId: null, cwd: "", managed: false, gone: false, subagents: [], usage: null, delegate: true, model: null, avatar: null }
  const ok = { engineUp: true, spaces: [], agents: [agent], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, agents: [{ ...agent, delegate: undefined }] })).toBe(false)
  expect(isAppState({ ...ok, agents: [{ ...agent, delegate: "on" }] })).toBe(false)
})

test("app state carries model lists of ids and labels, and each agent a model or null", () => {
  const agent = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "a", agentType: "claude", status: "idle", sessionId: null, cwd: "", managed: false, gone: false, subagents: [], usage: null, delegate: false, model: "sonnet", avatar: null }
  const ok = { engineUp: true, spaces: [], agents: [agent], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: { claude: [{ id: "sonnet", label: "Sonnet" }] }, kinds: {}, notes: [], groups: [] }
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, agents: [{ ...agent, model: null }] })).toBe(true)
  expect(isAppState({ ...ok, agents: [{ ...agent, model: undefined }] })).toBe(false)
  expect(isAppState({ ...ok, models: undefined })).toBe(false)
  expect(isAppState({ ...ok, models: { claude: [{ id: "sonnet" }] } })).toBe(false)
  expect(isAppState({ ...ok, models: { claude: "sonnet" } })).toBe(false)
})

test("a stored note needs every field as a string", () => {
  const note = { kind: "note", id: "n1", workspaceId: "w1", paneId: "w1:p1", agentName: "a", text: "Asked a to switch to Sonnet", at: "t" }
  expect(isStoredNote(note)).toBe(true)
  expect(isStoredNote({ ...note, text: 5 })).toBe(false)
  expect(isStoredNote({ ...note, kind: "reply" })).toBe(false)
  expect(isMessage(note)).toBe(false)
  const ok = { engineUp: true, spaces: [], agents: [], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [note], groups: [] }
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, notes: [{ ...note, at: 1 }] })).toBe(false)
})


test("agent and me avatars are null or a known choice", () => {
  const agent = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "a", agentType: "claude", status: "idle", sessionId: null, cwd: "", managed: false, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: "owl" }
  const ok = { engineUp: true, spaces: [], agents: [agent], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: "initials" }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [], groups: [] }
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, agents: [{ ...agent, avatar: "dragon" }] })).toBe(false)
  expect(isAppState({ ...ok, agents: [{ ...agent, avatar: undefined }] })).toBe(false)
  expect(isAppState({ ...ok, me: { displayName: "Ada", avatar: 3 } })).toBe(false)
})

test("state carries a kind label per agent type, as strings", () => {
  const ok = { engineUp: true, spaces: [], agents: [], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: { claude: "Claude agent" }, notes: [], groups: [] }
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, kinds: { claude: 1 } })).toBe(false)
  expect(isAppState({ ...ok, kinds: undefined })).toBe(false)
})

test("groups need an id, name, collapsed flag and space ids", () => {
  const ok = { ...state({ id: "w1", label: "a", homeFolder: null, homeLabel: null, topic: "", links: [] }), groups: [{ id: "g1", name: "Reviews", emoji: "", collapsed: false, spaceIds: ["w1"] }] }
  expect(isAppState(ok)).toBe(true)
  expect(isAppState({ ...ok, groups: [{ id: "g1", name: "Reviews", collapsed: "no", spaceIds: [] }] })).toBe(false)
  expect(isAppState({ ...ok, groups: [{ id: "g1", name: "Reviews", emoji: "", collapsed: false, spaceIds: [1] }] })).toBe(false)
  expect(isAppState({ ...ok, groups: undefined })).toBe(false)
})
