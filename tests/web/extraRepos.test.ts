import { expect, test } from "vitest"
import { extraReposErrorFrom, extraReposText, isExtraReposView, reposFromText } from "../../web/src/extraRepos.js"

test("reads the view only when it is whole", () => {
  expect(isExtraReposView({ repos: ["C:/a"] })).toBe(true)
  expect(isExtraReposView({ repos: [1] })).toBe(false)
  expect(isExtraReposView(null)).toBe(false)
})

test("one folder per line, blanks dropped", () => {
  expect(reposFromText(" C:\\api \r\n\n/home/web\n")).toEqual(["C:\\api", "/home/web"])
})

test("errors keep the server's code and index, name the folder, and fall back by status", () => {
  expect(extraReposErrorFrom(400, { error: "not_a_repo", index: 1 })).toEqual({ error: "not_a_repo", index: 1 })
  expect(extraReposErrorFrom(409, {})).toEqual({ error: "busy" })
  expect(extraReposErrorFrom(500, { error: "weird" })).toEqual({ error: "failed" })
  expect(extraReposText("not_a_repo", "C:/x")).toBe("C:/x is not a git repository.")
  expect(extraReposText("same_repo")).toBe("A folder is this project's own repo.")
  expect(extraReposErrorFrom(502, { error: "auth", index: 0 })).toEqual({ error: "auth", index: 0 })
  expect(extraReposErrorFrom(409, { error: "cloning", index: 2 })).toEqual({ error: "cloning", index: 2 })
  expect(extraReposText("no_managed", "acme/api")).toBe("acme/api: GitHub repos need Got6's workspace folder. Use a local path instead.")
})
