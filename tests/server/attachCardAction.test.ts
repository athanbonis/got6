import { expect, test } from "vitest"
import type { CardAction } from "../../src/shared/cardActions.js"
import { MAX_EXTRA_REPOS } from "../../src/shared/extraRepos.js"
import { attachNoticeText, createExtraAttacher, type AttachOutcome } from "../../src/server/repos/attachExtraRepo.js"
import { applyCardAction } from "../../src/server/spaces/cardActionApply.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { resolveCardAction } from "../../src/server/lead/leadTools.js"

const SNAP: EngineSnapshot = { spaces: [{ id: "w1", label: "api" }, { id: "desk", label: "Lead desk" }], agents: [] }
const ACTION: CardAction = { kind: "attach_repo", workspaceId: "w1", space: "api", repo: "acme/api" }
const base = { homes: { leadMessages: () => true, setLeadMessages: async () => undefined }, settings: { mine: () => false, setMine: async () => undefined } }

function attacher(outcome: AttachOutcome, count = 0) {
  const calls: string[] = []
  const notes: string[] = []
  let finish: () => void = () => undefined
  const finished = new Promise<void>((resolve) => (finish = resolve))
  const extras = createExtraAttacher({
    extraCount: () => count,
    attach: async (workspaceId, repo) => {
      calls.push(`${workspaceId} ${repo}`)
      return outcome
    },
    notice: (workspaceId, text) => {
      notes.push(`${workspaceId}: ${text}`)
      finish()
    },
  })
  return { extras, calls, notes, finished }
}

test("picking the card starts the attach in the background and says done; the note comes when it ends", async () => {
  const { extras, calls, notes, finished } = attacher({ ok: true, path: "C:/Got6/acme/api", already: false, untrusted: true })
  expect(await applyCardAction({ ...base, extras }, SNAP, ACTION)).toBe("done")
  await finished
  expect(calls).toEqual(["w1 acme/api"])
  expect(notes).toEqual(["w1: Added acme/api to api's Extra repos. The space no longer trusts repo agent settings. New agents there get a worktree in it."])
})

test("without the attacher, a gone space or a full list the card changes nothing", async () => {
  expect(await applyCardAction(base, SNAP, ACTION)).toBe("gone")
  const gone = attacher({ ok: true, path: "x", already: false, untrusted: true })
  expect(await applyCardAction({ ...base, extras: gone.extras }, { spaces: [], agents: [] }, ACTION)).toBe("gone")
  const full = attacher({ ok: true, path: "x", already: false, untrusted: true }, MAX_EXTRA_REPOS)
  expect(await applyCardAction({ ...base, extras: full.extras }, SNAP, ACTION)).toBe("failed")
  expect(gone.calls).toEqual([])
  expect(full.calls).toEqual([])
})

test("a failed attach is reported in a note and changes nothing here", async () => {
  const { extras, notes, finished } = attacher({ ok: false, error: "auth" })
  expect(await applyCardAction({ ...base, extras }, SNAP, ACTION)).toBe("done")
  await finished
  expect(notes[0]).toContain("Could not add acme/api")
  expect(notes[0]).toContain("nothing changed")
})

test("notice texts for each outcome", () => {
  expect(attachNoticeText({ ok: true, path: "p", already: true, untrusted: false }, "acme/api", "api")).toBe("acme/api is already in api's Extra repos.")
  expect(attachNoticeText({ ok: true, path: "p", already: false, untrusted: false }, "acme/api", "api")).toBe("Added acme/api to api's Extra repos. New agents there get a worktree in it.")
  expect(attachNoticeText({ ok: false, error: "too_many" }, "acme/api", "api")).toContain("5 repos")
  expect(attachNoticeText({ ok: false, error: "clone_failed" }, "acme/api", "api")).toContain("clone failed")
  expect(attachNoticeText({ ok: false, error: "auth" }, "acme/api", "api")).toContain("sign-in")
  expect(attachNoticeText({ ok: false, error: "busy" }, "acme/api", "api")).toContain("busy")
})

test("the lead's card action for attach_repo is resolved to the real space, never the desk", () => {
  expect(resolveCardAction(SNAP, "desk", { kind: "attach_repo", space: "API", repo: "acme/api" })).toEqual({ ok: true, action: ACTION })
  expect(resolveCardAction(SNAP, "desk", { kind: "attach_repo", space: "w1", repo: "acme/api" })).toEqual({ ok: true, action: ACTION })
  expect(resolveCardAction(SNAP, "desk", { kind: "attach_repo", space: "Lead desk", repo: "acme/api" }).ok).toBe(false)
  expect(resolveCardAction(SNAP, "desk", { kind: "attach_repo", space: "nope", repo: "acme/api" }).ok).toBe(false)
})
