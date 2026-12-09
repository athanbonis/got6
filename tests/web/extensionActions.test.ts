import { describe, expect, test } from "vitest"
import type { Space } from "../../src/shared/types.js"
import { actionSpace, freeSpaceName, prepareErrorText, runExtensionAction, samePath, type ExtensionActionDeps, type ExtensionActionInput, type PrepareResult } from "../../web/src/extensionActions.js"

const FOLDER = "C:\\clones\\api\\.worktrees\\pr-415-review"
const space = (id: string, label: string, homeFolder: string | null): Space => ({ id, label, homeFolder, homeLabel: null, topic: "", links: [] })
const prepared: PrepareResult = { ok: true, grant: "g1", folder: FOLDER, space: "api PR 415", prompt: "Review it.", notes: ["Reused."], kind: null }

function harness(patch: Partial<ExtensionActionDeps> = {}) {
  const calls: unknown[][] = []
  const deps: ExtensionActionDeps = {
    prepare: async (...args) => (calls.push(["prepare", ...args]), prepared),
    createSpace: async (...args) => (calls.push(["createSpace", ...args]), { ok: true, workspaceId: "w9" }),
    start: async (...args) => (calls.push(["start", ...args]), { ok: true, paneId: "w9:p1" }),
    send: async (...args) => (calls.push(["send", ...args]), { ok: true }),
    ...patch,
  }
  return { calls, deps }
}

const input = (spaces: Space[] = []): ExtensionActionInput => ({
  extension: "sample",
  action: "review",
  input: { pr: "api#415" },
  spaces,
  takenNames: () => ["review"],
  kindFor: () => "claude",
})

describe("runExtensionAction", () => {
  test("prepares, opens a space for the folder, starts there without a worktree, and sends the prompt once", async () => {
    const { calls, deps } = harness()
    expect(await runExtensionAction(input(), deps)).toEqual({ ok: true, spaceId: "w9", name: "review", notes: ["Reused."] })
    expect(calls).toEqual([
      ["prepare", "sample", "review", { pr: "api#415" }, "claude"],
      ["createSpace", "api PR 415", FOLDER, "g1"],
      ["start", "w9", "review", "claude", { cwd: FOLDER, grant: "g1" }],
      ["send", "w9:p1", "Review it."],
    ])
  })

  test("reuses the space whose home is that folder", async () => {
    const { calls, deps } = harness()
    const result = await runExtensionAction(input([space("w2", "anything", "c:/clones/api/.worktrees/pr-415-review/")]), deps)
    expect(result).toMatchObject({ ok: true, spaceId: "w2", name: "review-2" })
    expect(calls.map((call) => call[0])).toEqual(["prepare", "start", "send"])
  })

  test("a space with the same name but another home is never used: a new space with a free name is", async () => {
    const { calls, deps } = harness()
    const result = await runExtensionAction(input([space("w1", "API PR 415", "/elsewhere")]), deps)
    expect(result).toMatchObject({ ok: true, spaceId: "w9" })
    expect(calls[1]).toEqual(["createSpace", "api PR 415-2", FOLDER, "g1"])
  })

  test("stops at the first failure and says why", async () => {
    const signIn = harness({ prepare: async () => ({ ok: false, error: "sign_in", message: "Run tool login." }) })
    expect(await runExtensionAction(input(), signIn.deps)).toEqual({ ok: false, text: "Run tool login." })
    expect(signIn.calls).toEqual([])
    const refused = harness({ start: async () => ({ ok: false, error: "integration_args_refused" }) })
    expect(await runExtensionAction(input(), refused.deps)).toEqual({ ok: false, text: "The agent would not take the start options it was given." })
    expect(refused.calls.map((call) => call[0])).toEqual(["prepare", "createSpace"])
    const unsent = harness({ send: async () => ({ ok: false, error: "engine" }) })
    expect(await runExtensionAction(input(), unsent.deps)).toMatchObject({ ok: false, text: expect.stringContaining("Started review, but it did not get the prompt") })
  })

  test("a skill's command starts the kind it was found for, even in a space of another kind", async () => {
    const { calls, deps } = harness({ prepare: async () => ({ ...prepared, prompt: "/tool:skill", kind: "claude" }) })
    const home = space("w2", "x", FOLDER)
    await runExtensionAction({ ...input([home]), kindFor: (spaceId) => (spaceId === null ? "claude" : "other") }, deps)
    expect(calls).toEqual([
      ["start", "w2", "review-2", "claude", { cwd: FOLDER, grant: "g1" }],
      ["send", "w9:p1", "/tool:skill"],
    ])
  })

  test("says when the start options were left out", async () => {
    const { deps } = harness({ start: async () => ({ ok: true, paneId: "w9:p1", argsDropped: true }) })
    expect(await runExtensionAction(input(), deps)).toMatchObject({ ok: true, notes: ["Reused.", "Started without sample's start options: this agent kind does not take them."] })
  })
})

test("helpers", () => {
  expect(samePath("C:\\a\\b", "c:/a/b/")).toBe(true)
  expect(samePath("/a/B", "/a/b")).toBe(false)
  expect(actionSpace([space("w1", "API PR 415", "/elsewhere")], FOLDER)).toBeNull()
  expect(actionSpace([space("w2", "x", "c:/clones/api/.worktrees/pr-415-review")], FOLDER)?.id).toBe("w2")
  expect(freeSpaceName([space("w1", "a", null), space("w2", "A-2", null)], "a")).toBe("a-3")
  expect(freeSpaceName([space("w1", "b".repeat(40), null)], "b".repeat(40))).toBe(`${"b".repeat(38)}-2`)
  expect(freeSpaceName([], "c")).toBe("c")
  expect(prepareErrorText({ ok: false, error: "network" })).toBe("Could not reach Got6. Try again.")
  expect(prepareErrorText({ ok: false, error: "outside_roots", message: "Outside." })).toBe("Outside.")
})
