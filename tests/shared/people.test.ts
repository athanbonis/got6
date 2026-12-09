import { expect, test } from "vitest"
import { checkPersonInput, parseInviteCommand, personByName, type Person } from "../../src/shared/people.js"

const VALID = { name: "Rae", role: "reviewer", avatar: null, spaces: [{ workspaceId: "w1", label: "alpha", access: "read" }], mode: "ask" }

test("a valid person is kept, trimmed", () => {
  expect(checkPersonInput({ ...VALID, name: " Rae ", role: " reviewer " })).toEqual({ name: "Rae", role: "reviewer", avatar: null, spaces: [{ workspaceId: "w1", label: "alpha", access: "read" }], mode: "ask" })
  expect(checkPersonInput({ ...VALID, avatar: "fox", spaces: undefined })?.spaces).toEqual([])
})

test("bad names, roles, avatars, spaces and modes are refused", () => {
  expect(checkPersonInput({ ...VALID, name: "two words" })).toBeNull()
  expect(checkPersonInput({ ...VALID, name: "-x" })).toBeNull()
  expect(checkPersonInput({ ...VALID, role: "a\nb" })).toBeNull()
  expect(checkPersonInput({ ...VALID, role: "x".repeat(201) })).toBeNull()
  expect(checkPersonInput({ ...VALID, avatar: "dragon" })).toBeNull()
  expect(checkPersonInput({ ...VALID, spaces: [{ workspaceId: "w1", access: "admin" }] })).toBeNull()
  expect(checkPersonInput({ ...VALID, spaces: "w1" })).toBeNull()
  expect(checkPersonInput({ ...VALID, mode: "bypassPermissions" })).toBeNull()
  expect(checkPersonInput(null)).toBeNull()
})

test("a space listed twice counts once", () => {
  const spaces = [
    { workspaceId: "w1", label: "alpha", access: "read" },
    { workspaceId: "w1", label: "alpha", access: "edit" },
  ]
  expect(checkPersonInput({ ...VALID, spaces })?.spaces).toEqual([{ workspaceId: "w1", label: "alpha", access: "read" }])
})

test("/invite is parsed with or without @, name and task", () => {
  expect(parseInviteCommand("/invite @Rae review the auth PR")).toEqual({ name: "Rae", task: "review the auth PR" })
  expect(parseInviteCommand("/invite Rae review\nthe PR")).toEqual({ name: "Rae", task: "review\nthe PR" })
  expect(parseInviteCommand("/invite @Rae")).toEqual({ name: "Rae", task: null })
  expect(parseInviteCommand("/invite")).toEqual({ name: null, task: null })
  expect(parseInviteCommand("$invite @Rae review the auth PR")).toEqual({ name: "Rae", task: "review the auth PR" })
  expect(parseInviteCommand("$invite")).toEqual({ name: null, task: null })
  expect(parseInviteCommand("!invite @Rae x")).toBeNull()
  expect(parseInviteCommand("/invited @Rae x")).toBeNull()
  expect(parseInviteCommand("please /invite @Rae")).toBeNull()
})

test("a person is found by name, any case, with or without @", () => {
  const people = [{ id: "p1", name: "Rae" } as Person]
  expect(personByName(people, "@rae")?.id).toBe("p1")
  expect(personByName(people, "Sam")).toBeUndefined()
})
