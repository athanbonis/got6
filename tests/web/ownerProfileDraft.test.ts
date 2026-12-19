import { expect, test } from "vitest"
import { EMPTY_OWNER_PROFILE } from "../../src/shared/ownerProfile.js"
import { ownerDraftPatch } from "../../web/src/ownerProfileDraft.js"

const saved = { ...EMPTY_OWNER_PROFILE, name: "Sam", projects: "got6, site" }

test("nothing changed gives no patch", () => {
  expect(ownerDraftPatch(saved, { ...saved })).toEqual({})
  expect(ownerDraftPatch(saved, { ...saved, name: " Sam " })).toEqual({})
})

test("only the changed fields go", () => {
  expect(ownerDraftPatch(saved, { ...saved, length: "short", timezone: " Europe/Athens " })).toEqual({ length: "short", timezone: "Europe/Athens" })
  expect(ownerDraftPatch(saved, { ...saved, name: "" })).toEqual({ name: "" })
})
