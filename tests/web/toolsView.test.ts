import { expect, test } from "vitest"
import { setupCheck } from "../../src/shared/firstRun.js"
import { NEEDED_IDS, TOOL_IDS, toolsView, type ToolStates } from "../../web/src/toolsView.js"

const fine = (over: ToolStates = {}): ToolStates => ({
  gh: setupCheck("gh", "ready", "", { account: { name: "sam-example", plan: null } }),
  git: setupCheck("git", "ready", "git found."),
  ...over,
})

test("only git is needed by Got6 itself; the GitHub CLI is shown but optional; no agent is", () => {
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

test("a tool that needs the owner leaves the line and gets a card", () => {
  const view = toolsView(fine({ git: setupCheck("git", "missing", "git not found.", { command: "sudo apt install git" }) }))
  expect(view).toMatchObject({ mark: "needs", say: "1 needs you" })
  expect(view.names.map((name) => name.id)).toEqual(["gh"])
  expect(view.cards).toEqual([{ id: "git", tag: "Not installed", text: "Without it, Got6 can't clone repos or make spaces. Run this in a terminal, then check again.", command: "sudo apt install git", link: null, optional: false }])
})

test("gh is optional: its card shows but the line stays Ready", () => {
  const signedOut = toolsView(fine({ gh: setupCheck("gh", "sign-in", "gh is not signed in.", { fix: "Sign in.", command: "gh auth login" }) }))
  expect(signedOut).toMatchObject({ mark: "ok", say: "Ready", signedIn: null })
  expect(signedOut.cards).toEqual([{ id: "gh", tag: "Needs sign-in", text: "Adds PR and CI status. Run this in a terminal, then check again.", command: "gh auth login", link: null, optional: true }])
  const missing = toolsView(fine({ gh: setupCheck("gh", "missing", "gh not installed. Optional: adds PR and CI status.", { command: "sudo apt install gh" }) }))
  expect(missing).toMatchObject({ mark: "ok", say: "Ready" })
  expect(missing.cards[0]).toMatchObject({ tag: "Optional", text: "Adds PR and CI status. Run this in a terminal, then check again.", optional: true })
  expect(toolsView(fine({ gh: setupCheck("gh", "no-answer", "", { command: "gh auth status" }) })).say).toBe("Ready")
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

test("only needed tools are counted", () => {
  const view = toolsView(fine({ gh: "failed", git: setupCheck("git", "missing", "") }))
  expect(view.say).toBe("1 needs you")
  expect(view.cards.map((card) => card.id)).toEqual(["gh", "git"])
})

test("an agent's check never shows or counts here", () => {
  expect(toolsView(fine({ claude: setupCheck("claude", "missing", ""), codex: "failed" }))).toEqual(toolsView(fine()))
})
