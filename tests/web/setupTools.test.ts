import { expect, test } from "vitest"
import { setupCheck, type SetupCheckId } from "../../src/shared/firstRun.js"
import { ALL_PENDING, toolsView, type ToolStates } from "../../web/src/setupTools.js"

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
  expect(view.names).toEqual([{ id: "claude", busy: false }, { id: "gh", busy: false }, { id: "git", busy: false }])
  expect(view.optional.map((tool) => tool.id)).toEqual(["agy", "codex", "herdr", "tmux", "orca"])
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
  expect(view.names.map((name) => name.id)).toEqual(["claude", "git"])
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
  const broken = toolsView(fine({ claude: setupCheck("claude", "failed", "Got6 can't run this claude.", { fix: "Install the native one." }) })).cards[0]
  expect(broken).toMatchObject({ tag: "Can't run", text: "Got6 can't run this claude. Install the native one." })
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
  const again = (state: ToolStates["agy"]): boolean | undefined => toolsView(fine({ agy: state })).optional.find((tool) => tool.id === "agy")?.again
  expect(again("failed")).toBe(true)
  for (const state of ["failed", "no-answer", "sign-in"] as const) expect(again(setupCheck("agy", state, ""))).toBe(true)
  for (const state of ["ready", "missing"] as const) expect(again(setupCheck("agy", state, ""))).toBe(false)
  expect(again("pending")).toBe(false)
})

test("two tools that need the owner are counted", () => {
  const view = toolsView(fine({ gh: "failed", claude: setupCheck("claude", "missing", "") }))
  expect(view.say).toBe("2 need you")
  expect(view.cards.map((card) => card.id)).toEqual(["claude", "gh"])
})

test("an optional row is short: no name again, and Orca's long note stays under Your projects", () => {
  const text = (check: ReturnType<typeof setupCheck>): string | undefined => toolsView(fine({ [check.id]: check })).optional.find((tool) => tool.id === check.id)?.text
  expect(text(setupCheck("codex", "missing", "codex not found. Optional: it adds Codex agents (beta).", { fix: "Install it.", command: "npm install -g @openai/codex" }))).toBe("Not installed. It adds Codex agents (beta).")
  expect(text(setupCheck("herdr", "missing", "herdr not found. Optional: Setup can bring in its projects.", { link: "https://herdr.dev" }))).toBe("Not installed. Setup can bring in its projects.")
  expect(text(setupCheck("orca", "missing", "Got6 can't read Orca on this system. Optional."))).toBe("Got6 can't read Orca on this system.")
  expect(text(setupCheck("orca", "no-answer", "Orca is installed but did not answer. Open Orca, then look again."))).toBe("Installed, but Got6 can't read it yet.")
  expect(text(setupCheck("tmux", "failed", "tmux is installed but did not run.", { fix: "Try it in a terminal." }))).toBe("tmux is installed but did not run. Try it in a terminal.")
})
