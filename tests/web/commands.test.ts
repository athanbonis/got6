import { expect, test, vi } from "vitest"
import type { Agent, Space } from "../../src/shared/types.js"
import { createStandAsk, STAND_QUESTION, type StandAskOutcome } from "../../web/src/standAsk.js"
import { briefDispatch, parseBriefCommand, commandHints, hintKeyAction, oldCommandNote, parseCommand, parseStatusCommand, resolveEndTarget, resolveRenameTarget, startsInLabel } from "../../web/src/commands.js"

function agent(name: string, extra: Partial<Agent> = {}): Agent {
  return {
    paneId: `w1:${name}`,
    tabId: `w1:t-${name}`,
    workspaceId: "w1",
    name,
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "C:/work",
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

function space(extra: Partial<Space> = {}): Space {
  return { id: "w1", label: "garden", homeFolder: "C:/work/garden", homeLabel: "garden · main", topic: "", links: [], ...extra }
}

test("/new alone or with a name is the new command", () => {
  expect(parseCommand("/new")).toEqual({ kind: "new", name: null })
  expect(parseCommand("/new   ")).toEqual({ kind: "new", name: null })
  expect(parseCommand("/new fixer")).toEqual({ kind: "new", name: "fixer" })
  expect(parseCommand("/new  fixer  ")).toEqual({ kind: "new", name: "fixer" })
})

test("/end alone or with a target is the end command", () => {
  expect(parseCommand("/end")).toEqual({ kind: "end", target: null })
  expect(parseCommand("/end @fixer")).toEqual({ kind: "end", target: "@fixer" })
  expect(parseCommand("/end fixer ")).toEqual({ kind: "end", target: "fixer" })
})

test("/rename takes the rest as the new name; /close opens the close dialog", () => {
  expect(parseCommand("/rename")).toEqual({ kind: "rename", name: null })
  expect(parseCommand("/rename   ")).toEqual({ kind: "rename", name: null })
  expect(parseCommand("/rename  my garden ")).toEqual({ kind: "rename", name: "my garden" })
  expect(parseCommand("/close")).toEqual({ kind: "close" })
  expect(parseCommand("/close  ")).toEqual({ kind: "close" })
})

test("/standup alone or with a question is the stand-up command", () => {
  expect(parseCommand("/standup")).toEqual({ kind: "standup", text: null })
  expect(parseCommand("/standup  any news?  ")).toEqual({ kind: "standup", text: "any news?" })
})

test("anything else is plain text for the agent", () => {
  for (const text of ["/standupd", "/Standup", "/standups", "/hud", "/renamed", "/closer", "/RENAME x", "/Close", " /close", "/close now", "/rename\nx", "/newer", "/endgame", " /new", "/compact", "/NEW", "/new\nfixer", "/end\tx", "hello /new", "/", "", "@a /new", "/news x"]) {
    expect(parseCommand(text)).toEqual({ kind: "none" })
  }
})

test("/end without a target picks the one live agent, else asks who", () => {
  const one = agent("fixer")
  expect(resolveEndTarget(null, [one, agent("old", { gone: true })])).toEqual({ agent: one })
  expect(resolveEndTarget(null, [one, agent("other")])).toEqual({ error: "say_who" })
  expect(resolveEndTarget(null, [])).toEqual({ error: "say_who" })
  expect(resolveEndTarget("@", [one])).toEqual({ error: "say_who" })
})

test("/end with a name finds the live agent, with or without @, ignoring case", () => {
  const fixer = agent("fixer")
  const members = [fixer, agent("other")]
  expect(resolveEndTarget("@fixer", members)).toEqual({ agent: fixer })
  expect(resolveEndTarget("FIXER", members)).toEqual({ agent: fixer })
})

test("/end with an unknown or closed agent's name says so", () => {
  const members = [agent("fixer"), agent("old", { gone: true })]
  expect(resolveEndTarget("@nobody", members)).toEqual({ error: "unknown", name: "nobody" })
  expect(resolveEndTarget("old", members)).toEqual({ error: "unknown", name: "old" })
})

test("command hints show for a leading $ while the text is a prefix of a command", () => {
  expect(commandHints("$").map((hint) => hint.word)).toEqual(["$new", "$end", "$rename", "$close", "$standup"])
  expect(commandHints("$s").map((hint) => hint.word)).toEqual(["$standup"])
  expect(commandHints("$h")).toEqual([])
  expect(commandHints("$r").map((hint) => hint.word)).toEqual(["$rename"])
  expect(commandHints("$n").map((hint) => hint.word)).toEqual(["$new"])
  for (const text of ["", "/", "/n", "$x", "$rename", "$close", "$new x", " $", "x$", "$N", "$standup x"]) expect(commandHints(text)).toEqual([])
})

test("Got6's commands start with $; the old / forms still work for now", () => {
  expect(parseCommand("$new fixer")).toEqual({ kind: "new", name: "fixer" })
  expect(parseCommand("$end @fixer")).toEqual({ kind: "end", target: "@fixer" })
  expect(parseCommand("$rename my garden")).toEqual({ kind: "rename", name: "my garden" })
  expect(parseCommand("$close")).toEqual({ kind: "close" })
  expect(parseCommand("$standup any news?")).toEqual({ kind: "standup", text: "any news?" })
  for (const text of ["$newer", " $new", "$NEW", "$close now", "$", "!new", "@a $new"]) expect(parseCommand(text)).toEqual({ kind: "none" })
})

test("an old / form gets a note with its new $ form", () => {
  expect(oldCommandNote("/new fixer")).toBe("/new is now $new.")
  expect(oldCommandNote("/standup")).toBe("/standup is now $standup.")
  expect(oldCommandNote("/invite @Rae review")).toBe("/invite is now $invite.")
  expect(oldCommandNote("$new")).toBeNull()
  expect(oldCommandNote("/compact")).toBeNull()
})

test("the starts-in label uses the home label, else nothing", () => {
  expect(startsInLabel(space())).toBe("garden · main")
  expect(startsInLabel(space({ homeLabel: null }))).toBe("C:/work/garden")
  expect(startsInLabel(space({ homeFolder: null, homeLabel: null }))).toBeNull()
})

test("in the hint list, Enter and Tab complete, Shift+Enter is left for a newline", () => {
  expect(hintKeyAction("Enter", false)).toBe("complete")
  expect(hintKeyAction("Tab", false)).toBe("complete")
  expect(hintKeyAction("Enter", true)).toBeNull()
  expect(hintKeyAction("ArrowDown", false)).toBe("next")
  expect(hintKeyAction("ArrowUp", false)).toBe("previous")
  expect(hintKeyAction("Escape", false)).toBe("close")
  expect(hintKeyAction("a", false)).toBeNull()
})

test("/rename @agent new-name renames a live agent in the channel; anything else names the space", () => {
  const fixer = agent("fixer")
  const members = [fixer, agent("old", { gone: true })]
  expect(resolveRenameTarget("@fixer docs-pass", members)).toEqual({ kind: "agent", agent: fixer, name: "docs-pass" })
  expect(resolveRenameTarget("@FIXER  docs-pass ", members)).toEqual({ kind: "agent", agent: fixer, name: "docs-pass" })
  expect(resolveRenameTarget("@fixer", members)).toEqual({ kind: "agent_needs_name", agent: fixer })
  expect(resolveRenameTarget("my garden", members)).toEqual({ kind: "space", name: "my garden" })
  expect(resolveRenameTarget("@old shed", members)).toEqual({ kind: "space", name: "@old shed" })
  expect(resolveRenameTarget("@nobody here", members)).toEqual({ kind: "space", name: "@nobody here" })
})

test("status: the whole text only, with $ or /", () => {
  expect(parseStatusCommand("/status")).toBe(true)
  expect(parseStatusCommand("$status ")).toBe(true)
  expect(parseStatusCommand("/status now")).toBe(false)
  expect(parseStatusCommand("what is the status")).toBe(false)
  expect(parseCommand("/status")).toEqual({ kind: "none" })
})

test("/brief is the whole text only; with more text it goes to the lead as is", () => {
  expect(parseBriefCommand("/brief")).toBe(true)
  expect(parseBriefCommand("/Brief ")).toBe(true)
  expect(parseBriefCommand("/brief now")).toBe(false)
  expect(parseBriefCommand("brief")).toBe(false)
  expect(parseBriefCommand("$brief")).toBe(false)
})

test("/brief dispatch: sends once, clears only on success, a second press while going does nothing", async () => {
  let release: (outcome: StandAskOutcome) => void = () => {}
  const send = vi.fn(() => new Promise<StandAskOutcome>((resolve) => (release = resolve)))
  const ask = createStandAsk(send)
  const first = briefDispatch(ask)
  const second = await briefDispatch(ask)
  expect(second).toBe(false)
  release({ ok: true, note: null })
  expect(await first).toBe(true)
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith(STAND_QUESTION)
  expect(await briefDispatch(async () => ({ ok: false }))).toBe(false)
  expect(await briefDispatch(async () => { throw new Error("x") })).toBe(false)
})
