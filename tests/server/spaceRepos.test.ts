import { expect, test } from "vitest"
import { createReposOf } from "../../src/server/repos/spaceRepos.js"

const SPACE = { id: "w1", label: "garden" }
function homes(folder: string | null, source: string | null, extra: string[] = []) {
  return { get: () => folder, source: () => source, extraRepos: () => extra }
}
const remotes: Record<string, string | null> = {
  "C:/a": "https://github.com/Acme/Widgets.git",
  "C:/b": "git@github.com:jane-doe-acme/api.git",
  "C:/none": null,
}
const remoteOf = async (folder: string) => remotes[folder] ?? null

test("main folder and extra repos give lowercase owner/name", async () => {
  expect(await createReposOf(homes("C:/a", null, ["C:/b"]), remoteOf)(SPACE)).toEqual(["acme/widgets", "jane-doe-acme/api"])
})

test("the clone source counts, and covers a folder without an origin", async () => {
  expect(await createReposOf(homes("C:/none", "acme/widgets"), remoteOf)(SPACE)).toEqual(["acme/widgets"])
})

test("unknown when the folder or an extra repo has no readable origin, or there is no folder", async () => {
  expect(await createReposOf(homes("C:/none", null), remoteOf)(SPACE)).toBeNull()
  expect(await createReposOf(homes("C:/a", null, ["C:/none"]), remoteOf)(SPACE)).toBeNull()
  expect(await createReposOf(homes(null, null), remoteOf)(SPACE)).toBeNull()
})

test("no main repo: unknown, even with extra repos", async () => {
  expect(await createReposOf(homes(null, null, ["C:/b"]), remoteOf)(SPACE)).toBeNull()
  expect(await createReposOf(homes("C:/none", null, ["C:/b"]), remoteOf)(SPACE)).toBeNull()
})
