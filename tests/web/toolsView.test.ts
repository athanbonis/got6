import { expect, test } from "vitest"
import { setupCheck } from "../../src/shared/firstRun.js"
import { NEEDED_IDS, TOOL_IDS, toolsView, type ToolStates } from "../../web/src/toolsView.js"

const fine = (over: ToolStates = {}): ToolStates => ({
  gh: setupCheck("gh", "ready", "", { account: { name: "sam-example", plan: null } }),
  git: setupCheck("git", "ready", "git found."),
  ...over,
})

test("only git is needed by Got6 itself; gh is shown but optional; no agent is", () => {
  expect(TOOL_IDS).toEqual(["gh", "git"])
  expect(NEEDED_IDS).toEqual(["git"])
})

test("all fine: one line, no cards, and who is signed in", () => {
  expect(toolsView(fine())).toEqual({ mark: "ok", say: "Ready", cards: [], names: [{ id: "gh", busy: false }, { id: "git", busy: false }], signedIn: "Signed in: GitHub as sam-example." })
})

test("while checking, each tool shows as busy and nobody is named", () => {
  const view = toolsView({})
  expect(view).toMatchObject({ mark: "checking", say: "Checking…", cards: [], signedIn: null })
  expect(view.names.every((name) => name.busy)).toBe(true)
})

test("a gh that needs the owner gets a card, but the line stays Ready", () => {
  const view = toolsView(fine({ gh: setupCheck("gh", "sign-in", "gh is not signed in.", { fix: "Sign in.", command: "gh auth login" }) }))
  expect(view).toMatchObject({ mark: "ok", say: "Ready", signedIn: null })
  expect(view.names.map((name) => name.id)).toEqual(["git"])
  expect(view.cards).toEqual([{ id: "gh", tag: "Needs sign-in", text: "Adds PR and CI status. Run this in a terminal, then check again.", command: "gh auth login", link: null, optional: true }])
  const [missing] = toolsView(fine({ gh: setupCheck("gh", "missing", "", { command: "sudo pacman -S github-cli" }) })).cards
  expect(missing).toMatchObject({ tag: "Optional", text: "Adds PR and CI status. Run this in a terminal, then check again.", optional: true })
})

test("git that needs the owner counts", () => {
  const view = toolsView(fine({ git: setupCheck("git", "missing", "", { command: "sudo pacman -S git" }) }))
  expect(view).toMatchObject({ mark: "needs", say: "1 needs you" })
  expect(view.cards[0]).toMatchObject({ id: "git", tag: "Not installed", optional: false })
})

test("no answer is its own state, never missing", () => {
  const [card] = toolsView(fine({ gh: setupCheck("gh", "no-answer", "gh did not answer.", { command: "gh auth status" }) })).cards
  expect(card).toMatchObject({ tag: "Couldn't check", command: "gh auth status" })
  expect(card?.text).toContain("could not be checked just now (no answer in time, or GitHub busy)")
  expect(toolsView(fine({ git: "failed" })).cards[0]).toMatchObject({ tag: "Couldn't check", text: "Got6 did not answer. Check again.", command: null })
})

test("with no verified command the card gives the install page, and one that can't run says why", () => {
  const [missing] = toolsView(fine({ git: setupCheck("git", "missing", "git not found.", { link: "https://git-scm.com/downloads" }) })).cards
  expect(missing).toMatchObject({ tag: "Not installed", command: null, link: "https://git-scm.com/downloads" })
  expect(missing?.text).toContain("Install it from its own page")
  expect(toolsView(fine({ gh: setupCheck("gh", "failed", "gh can't run here.", { fix: "Reinstall it." }) })).cards[0]).toMatchObject({ tag: "Can't run", text: "gh can't run here. Reinstall it." })
})

test("only the tools that are not optional are counted", () => {
  const view = toolsView(fine({ gh: "failed", git: setupCheck("git", "missing", "") }))
  expect(view.say).toBe("1 needs you")
  expect(view.cards.map((card) => card.id)).toEqual(["gh", "git"])
})

test("an agent's check never shows or counts here", () => {
  expect(toolsView(fine({ claude: setupCheck("claude", "missing", ""), codex: "failed" }))).toEqual(toolsView(fine()))
})
