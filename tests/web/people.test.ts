import { expect, test } from "vitest"
import type { Person } from "../../src/shared/people.js"
import { accessIn, handoffLine, inviteByName, inviteJob, inviteResultText, peopleErrorText, withSpaceAccess } from "../../web/src/people.js"

const RAE: Person = { id: "p1", name: "Rae", role: "reviewer", avatar: null, spaces: [{ workspaceId: "w1", label: "alpha", access: "read" }], mode: "ask" }

test("a space's access is set, changed or removed", () => {
  const alpha = { id: "w1", label: "alpha" }
  expect(withSpaceAccess(RAE.spaces, alpha, "edit")).toEqual([{ workspaceId: "w1", label: "alpha", access: "edit" }])
  expect(withSpaceAccess(RAE.spaces, alpha, null)).toEqual([])
  expect(withSpaceAccess([], { id: "w2", label: "beta" }, "read")).toEqual([{ workspaceId: "w2", label: "beta", access: "read" }])
  expect(accessIn(RAE, "w1")).toBe("read")
  expect(accessIn(RAE, "w2")).toBeNull()
})

test("an invite starts a job named after the person and sends the task", async () => {
  const calls: unknown[] = []
  const result = await inviteJob(
    { person: RAE, spaceId: "w1", task: "Review the PR", takenNames: ["rae"], kind: "claude", worktree: true },
    {
      start: async (...args) => {
        calls.push(["start", ...args])
        return { ok: true, paneId: "pp-1" }
      },
      send: async (...args) => {
        calls.push(["send", ...args])
        return { ok: true }
      },
    },
  )
  expect(result).toEqual({ ok: true, name: "rae-2" })
  expect(calls).toEqual([
    ["start", "w1", "rae-2", "claude", true, "p1"],
    ["send", "pp-1", "Review the PR"],
  ])
})

test("a refused invite says why, and a lost task says the text is kept", async () => {
  const refused = await inviteJob(
    { person: RAE, spaceId: "w2", task: "x", takenNames: [], kind: "claude", worktree: false },
    { start: async () => ({ ok: false, error: "not_allowed", reason: "Rae is not allowed in this space." }), send: async () => ({ ok: true }) },
  )
  expect(inviteResultText(refused)).toBe("Rae is not allowed in this space.")
  const lost = await inviteJob(
    { person: RAE, spaceId: "w1", task: "x", takenNames: [], kind: "claude", worktree: false },
    { start: async () => ({ ok: true, paneId: "pp-1" }), send: async () => ({ ok: false, error: "setting_up" }) },
  )
  expect(inviteResultText(lost)).toContain("Started rae, but it did not get the task")
  expect(inviteResultText(lost)).toContain("Your text is still here.")
  expect(peopleErrorText({ error: "weird" })).toBe("Something went wrong. Try again.")
})

test("/invite finds the person by name, or says nobody has it", async () => {
  const base = { spaceId: "w1", task: "Review", takenNames: [], kind: "claude", worktree: false }
  const deps = { list: async () => ({ ok: true as const, people: [RAE] }), start: async () => ({ ok: true as const, paneId: "pp-1" }), send: async () => ({ ok: true as const }) }
  expect(await inviteByName({ ...base, name: "@rae" }, deps)).toBeNull()
  expect(await inviteByName({ ...base, name: "Sam" }, deps)).toBe("No person called Sam.")
})

test("the End dialog's handoff line follows the job", () => {
  const person = { id: "p1", name: "Rae", readOnly: false, handoff: null }
  expect(handoffLine(person)).toContain("Ask for a handoff first")
  expect(handoffLine({ ...person, handoff: "asked" })).toContain("Waiting for Rae's handoff")
  expect(handoffLine({ ...person, handoff: "saved" })).toContain("saved to their memory")
})
