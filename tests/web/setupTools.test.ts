import { expect, test } from "vitest"
import { setupCheck, type SetupCheckId } from "../../src/shared/firstRun.js"
import { ALL_PENDING, knownSignedIn, toolsView, type ToolStates } from "../../web/src/setupTools.js"

const fine = (over: Partial<ToolStates> = {}): ToolStates => {
  const ready = (id: SetupCheckId) => setupCheck(id, "ready", `${id} found.`)
  return {
    claude: setupCheck("claude", "ready", "", { account: { name: "sam@example.com", plan: "max" } }),
    gh: setupCheck("gh", "ready", "", { account: { name: "sam-example", plan: null } }),
    git: ready("git"),
    codex: ready("codex"),
    agy: ready("agy"),
    herdr: ready("herdr"),
    tmux: ready("tmux"),
    orca: ready("orca"),
    ...over,
  }
}

test("all fine: one line, no cards, and who is signed in", () => {
  const view = toolsView(fine())
  expect(view).toMatchObject({ mark: "ok", say: "All ready", cards: [], signedIn: "Signed in: Claude Code as sam@example.com, GitHub as sam-example." })
  expect(view.names).toEqual([{ id: "claude", busy: false }, { id: "codex", busy: false }, { id: "agy", busy: false }, { id: "gh", busy: false }, { id: "git", busy: false }])
  expect(view.optional.map((tool) => tool.id)).toEqual(["herdr", "tmux", "orca"])
})

test("while checking, every needed tool shows as busy and nobody is named", () => {
  const view = toolsView(ALL_PENDING)
  expect(view).toMatchObject({ mark: "checking", say: "Checking", cards: [], signedIn: null })
  expect(view.names.every((name) => name.busy)).toBe(true)
  expect(view.optional.every((tool) => tool.text === "Checking…" && tool.command === null)).toBe(true)
})

test("a needed tool that needs the owner leaves the line and gets a card", () => {
  const view = toolsView(fine({ gh: setupCheck("gh", "sign-in", "gh is not signed in.", { fix: "Sign in.", command: "gh auth login" }) }))
  expect(view).toMatchObject({ mark: "needs", say: "1 needs you", signedIn: "Signed in: Claude Code as sam@example.com." })
  expect(view.names.map((name) => name.id)).toEqual(["claude", "codex", "agy", "git"])
  expect(view.cards).toEqual([
    { id: "gh", tag: "Needs sign-in", text: "Without it, pull requests don't show and private repos may not clone. Run this in a terminal, then check again.", lead: "Without it, pull requests don't show and private repos may not clone.", missing: false, command: "gh auth login", link: null },
  ])
})

test("no answer is its own state, never missing", () => {
  const [card] = toolsView(fine({ gh: setupCheck("gh", "no-answer", "gh did not answer.", { command: "gh auth status" }) })).cards
  expect(card).toMatchObject({ tag: "Couldn't check", command: "gh auth status" })
  expect(card.text).toContain("did not answer in time")
  expect(toolsView(fine({ git: "failed" })).cards[0]).toMatchObject({ tag: "Couldn't check", text: "Got6 did not answer. Check again.", command: null })
})

test("with no verified command the card gives the install page, and one that can't run says why", () => {
  const missing = toolsView(fine({ git: setupCheck("git", "missing", "git not found.", { link: "https://git-scm.com/downloads" }) })).cards[0]
  expect(missing).toMatchObject({ tag: "Not installed", command: null, link: "https://git-scm.com/downloads" })
  expect(missing.text).toContain("Install it from its own page")
})

test("optional tools never count or get a card; what is wrong shows in their own line", () => {
  const view = toolsView(
    fine({
      codex: setupCheck("codex", "sign-in", "Codex is not signed in.", { fix: "Run codex login.", command: "codex login" }),
      tmux: setupCheck("tmux", "missing", "tmux is not installed.", { fix: "Run this.", command: "apt install tmux", link: "https://example.com" }),
      orca: "failed",
    }),
  )
  expect(view.mark).toBe("ok")
  expect(view.optional.find((tool) => tool.id === "codex")).toEqual({ id: "codex", text: "Codex is not signed in. Run codex login.", missing: false, command: "codex login", link: null, again: true })
  expect(view.optional.find((tool) => tool.id === "tmux")).toEqual({ id: "tmux", text: "Not installed. Setup can bring in its projects.", missing: true, command: "apt install tmux", link: null, again: false })
  expect(view.optional.find((tool) => tool.id === "orca")?.text).toBe("Got6 did not answer.")
})

test("an optional tool offers to check again when the check failed, got no answer or needs sign-in, never when ready or missing", () => {
  const again = (state: ToolStates["agy"]): boolean | undefined => toolsView(fine({ agy: state })).optional.find((tool) => tool.id === "agy")?.again ?? false
  expect(again("failed")).toBe(true)
  for (const state of ["failed", "no-answer", "sign-in"] as const) expect(again(setupCheck("agy", state, ""))).toBe(true)
  for (const state of ["ready", "missing"] as const) expect(again(setupCheck("agy", state, ""))).toBe(false)
  expect(again("pending")).toBe(false)
})

test("two tools that need the owner are counted", () => {
  const view = toolsView(fine({ gh: "failed", git: setupCheck("git", "missing", "") }))
  expect(view.say).toBe("2 need you")
  expect(view.cards.map((card) => card.id)).toEqual(["gh", "git"])
})

test("an optional row is short: no name again, and Orca's long note stays under Your projects", () => {
  const text = (check: ReturnType<typeof setupCheck>): string | undefined => toolsView(fine({ [check.id]: check })).optional.find((tool) => tool.id === check.id)?.text
  expect(text(setupCheck("codex", "missing", "codex not found. Optional: it adds Codex agents (beta).", { fix: "Install it.", command: "npm install -g @openai/codex" }))).toBe("Not installed. It adds Codex agents (beta).")
  expect(text(setupCheck("herdr", "missing", "herdr not found. Optional: Setup can bring in its projects.", { link: "https://herdr.dev" }))).toBe("Not installed. Setup can bring in its projects.")
  expect(text(setupCheck("orca", "missing", "Got6 can't read Orca on this system. Optional."))).toBe("Got6 can't read Orca on this system.")
  expect(text(setupCheck("orca", "no-answer", "Orca is installed but did not answer. Open Orca, then look again."))).toBe("Installed, but Got6 can't read it yet.")
  expect(text(setupCheck("tmux", "failed", "tmux is installed but did not run.", { fix: "Try it in a terminal." }))).toBe("tmux is installed but did not run. Try it in a terminal.")
})

// The three agents. The block only when none is there; one that is there but not ready gets a card.
const none = (over: Partial<ToolStates> = {}): ToolStates =>
  fine({
    claude: setupCheck("claude", "missing", "", { command: "curl -fsSL https://claude.ai/install.sh | bash" }),
    codex: setupCheck("codex", "missing", "", { command: "curl codex" }),
    agy: setupCheck("agy", "missing", "", { command: "curl agy" }),
    ...over,
  })

test("all three missing: one block with the three, no agent card, counted as one", () => {
  const view = toolsView(none())
  expect(view.choice?.map((row) => [row.id, row.missing, row.command !== null])).toEqual([["claude", true, true], ["codex", true, true], ["agy", true, true]])
  expect(view.choice?.[0].line).toBe("Runs agents and the lead.")
  expect(view.cards).toEqual([])
  expect(view.names.map((name) => name.id)).toEqual(["gh", "git"])
  expect(view).toMatchObject({ mark: "needs", say: "1 needs you" })
  expect(view.optional.map((tool) => tool.id)).toEqual(["herdr", "tmux", "orca"])
  expect(toolsView(none({ gh: "failed" })).say).toBe("2 need you")
})

test("each agent alone is enough: the block goes and the other two fold into optional with their Install", () => {
  for (const id of ["claude", "codex", "agy"] as const) {
    const view = toolsView(none({ [id]: setupCheck(id, "ready", "") }))
    expect(view.choice).toBeNull()
    expect(view.names.map((name) => name.id)).toEqual([id, "gh", "git"])
    expect(view).toMatchObject({ mark: "ok", say: "All ready" })
    const folded = view.optional.filter((tool) => ["claude", "codex", "agy"].includes(tool.id))
    expect(folded.map((tool) => tool.id)).toEqual((["claude", "agy", "codex"] as const).filter((other) => other !== id))
    expect(folded.every((tool) => tool.missing && tool.command !== null)).toBe(true)
  }
})

test("claude folded away says what is lost: the lead", () => {
  const claude = toolsView(none({ codex: setupCheck("codex", "ready", "") })).optional.find((tool) => tool.id === "claude")
  expect(claude?.text).toBe("Not installed. Without it, the lead can't run.")
})

test("an agent that is there but not ready, with none ready, gets its own card; the missing ones fold, no block", () => {
  const view = toolsView(none({ codex: setupCheck("codex", "sign-in", "Codex is not signed in.", { fix: "Run codex login.", command: "codex login" }) }))
  expect(view.choice).toBeNull()
  expect(view.cards.map((card) => [card.id, card.tag])).toEqual([["codex", "Needs sign-in"]])
  expect(view).toMatchObject({ mark: "needs", say: "1 needs you" })
  expect(view.optional.map((tool) => [tool.id, tool.missing])).toEqual([["claude", true], ["agy", true], ["herdr", false], ["tmux", false], ["orca", false]])
  const two = toolsView(none({ claude: setupCheck("claude", "sign-in", "Claude Code is not signed in."), agy: "failed" }))
  expect(two.cards.map((card) => [card.id, card.tag])).toEqual([["claude", "Needs sign-in"], ["agy", "Couldn't check"]])
  expect(two.say).toBe("2 need you")
})

test("claude that is there but not ready always gets a card, even when codex or agy is ready", () => {
  const view = toolsView(fine({ claude: setupCheck("claude", "failed", "Got6 can't run this claude.", { fix: "Install the native one." }) }))
  expect(view.cards).toMatchObject([{ id: "claude", tag: "Can't run", text: "Got6 can't run this claude. Install the native one." }])
  expect(view).toMatchObject({ mark: "needs", say: "1 needs you" })
  expect(view.names.map((name) => name.id)).toEqual(["codex", "agy", "gh", "git"])
  expect(toolsView(fine({ claude: setupCheck("claude", "sign-in", "") })).cards[0].tag).toBe("Needs sign-in")
  expect(toolsView(fine({ claude: "failed" })).cards[0]).toMatchObject({ id: "claude", tag: "Couldn't check" })
})

test("codex signed out with another agent ready stays folded under optional", () => {
  const view = toolsView(fine({ codex: setupCheck("codex", "sign-in", "Codex is not signed in.", { command: "codex login" }) }))
  expect(view.cards).toEqual([])
  expect(view.mark).toBe("ok")
  expect(view.optional.find((tool) => tool.id === "codex")).toMatchObject({ missing: false, again: true })
})

test("while an agent check is pending and none is ready, it says Checking and shows no block", () => {
  const view = toolsView(none({ codex: "pending" }))
  expect(view.choice).toBeNull()
  expect(view).toMatchObject({ mark: "checking", say: "Checking" })
  expect(view.names).toEqual([{ id: "codex", busy: true }, { id: "gh", busy: false }, { id: "git", busy: false }])
  expect(toolsView(none({ codex: "pending", agy: setupCheck("agy", "ready", "") })).choice).toBeNull()
  // a signed-out codex waits for the rest before it gets a card
  expect(toolsView(none({ codex: setupCheck("codex", "sign-in", ""), agy: "pending" })).cards).toEqual([])
})

test("all three ready: all in the line, nothing in the block or folded", () => {
  const view = toolsView(fine())
  expect(view.choice).toBeNull()
  expect(view.optional.some((tool) => ["claude", "codex", "agy"].includes(tool.id))).toBe(false)
})

test("an agent just installed and waiting for sign-in stays in the main view, and the others fold", () => {
  const view = toolsView(none({ claude: setupCheck("claude", "sign-in", "Claude Code is not signed in.") }), ["claude"])
  expect(view.choice).toBeNull()
  expect(view.cards).toEqual([])
  expect(view.signIn).toEqual(["claude"])
  expect(view).toMatchObject({ mark: "needs", say: "1 needs you" })
  expect(view.optional.map((tool) => tool.id)).toEqual(["agy", "codex", "herdr", "tmux", "orca"])
  const ready = toolsView(none({ agy: setupCheck("agy", "ready", "") }), ["agy"])
  expect(ready.signIn).toEqual(["agy"])
  expect(ready.names.map((name) => name.id)).toContain("agy")
})

test("the check knows who is signed in only when it has an account", () => {
  expect(knownSignedIn(setupCheck("claude", "ready", "", { account: { name: "sam@example.com", plan: null } }))).toBe(true)
  expect(knownSignedIn(setupCheck("agy", "ready", ""))).toBe(false)
  expect(knownSignedIn("pending")).toBe(false)
})
