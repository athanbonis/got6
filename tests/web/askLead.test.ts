import { expect, test } from "vitest"
import { leadAskFor, moveToGroupAsk, NEW_GROUP_ASK, NEW_PROJECT_ASK, renameGroupAsk, renameProjectAsk } from "../../web/src/askLead.js"

test("menus send one plain line to the lead", () => {
  expect(NEW_PROJECT_ASK).toBe("I want to start a new project.")
  expect(NEW_GROUP_ASK).toBe("I want to make a new group.")
  expect(renameProjectAsk("payments")).toBe("I want to rename payments.")
  expect(moveToGroupAsk("infra")).toBe("I want to move infra to a group.")
  expect(renameGroupAsk("Work")).toBe("I want to rename the Work group.")
})

test("the lead takes New group, Rename group and Move to group; emoji and delete keep their dialogs", () => {
  const group = { id: "g1", name: "Work" }
  const space = { id: "s1", label: "infra" }
  expect(leadAskFor({ kind: "create" })).toBe(NEW_GROUP_ASK)
  expect(leadAskFor({ kind: "rename", group })).toBe("I want to rename the Work group.")
  expect(leadAskFor({ kind: "assign", space })).toBe("I want to move infra to a group.")
  expect(leadAskFor({ kind: "emoji", group } as { kind: string })).toBeNull()
  expect(leadAskFor({ kind: "spaceEmoji", space } as { kind: string })).toBeNull()
  expect(leadAskFor({ kind: "delete", group } as { kind: string })).toBeNull()
})
