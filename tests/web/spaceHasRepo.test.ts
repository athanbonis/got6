import { expect, test } from "vitest"
import type { Space } from "../../src/shared/types.js"
import { spaceHasRepo } from "../../web/src/spaceHasRepo.js"

const folderSpace: Space = { id: "w1", label: "notes", homeFolder: "/spaces/notes", homeLabel: "notes", topic: "", links: [], folderSpace: true }

test("a plain-folder space with nothing attached has no repo", () => {
  expect(spaceHasRepo(folderSpace)).toBe(false)
})

test("a repo space, the Lead desk and an unknown space count as having one", () => {
  expect(spaceHasRepo({ ...folderSpace, folderSpace: undefined })).toBe(true)
  expect(spaceHasRepo({ ...folderSpace, leadDesk: true })).toBe(true)
  expect(spaceHasRepo(undefined)).toBe(true)
})

test("an attached, cloning, extra or linked repo gives a plain-folder space one", () => {
  expect(spaceHasRepo({ ...folderSpace, attachedRepos: [{ id: "r1", name: "shop", path: "/c/shop" }] })).toBe(true)
  expect(spaceHasRepo({ ...folderSpace, cloning: ["acme/shop"] })).toBe(true)
  expect(spaceHasRepo({ ...folderSpace, extraRepos: ["acme/shop"] })).toBe(true)
  expect(spaceHasRepo({ ...folderSpace, github: "acme/shop" })).toBe(true)
  expect(spaceHasRepo({ ...folderSpace, links: [{ label: "PR", url: "https://github.com/acme/shop/pull/3" }] })).toBe(true)
})
