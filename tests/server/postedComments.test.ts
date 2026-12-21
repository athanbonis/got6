import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createPostedBook, createPostedWatch, isGhCommentWrite, MAX_POSTED, openPostedBook, parsePostedFile, POSTED_FILE, postedRefsIn } from "../../src/server/prs/postedComments.js"
import { tempDir } from "./tempDir.js"

const PR = "https://github.com/acme/widgets/pull/7"
let dir: string

beforeEach(async () => {
  dir = await tempDir("got6-posted-")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test("only calls that post a comment, reply or review count as writes", () => {
  expect(isGhCommentWrite(`gh pr comment 7 --body "done"`)).toBe(true)
  expect(isGhCommentWrite(`gh issue comment 3 -b hi`)).toBe(true)
  expect(isGhCommentWrite(`gh pr review 7 --comment -b ok`)).toBe(true)
  expect(isGhCommentWrite(`gh api repos/acme/widgets/pulls/7/comments/5/replies -f body=thanks`)).toBe(true)
  expect(isGhCommentWrite(`gh api -X POST repos/acme/widgets/issues/7/comments --input body.json`)).toBe(true)
  expect(isGhCommentWrite(`gh api repos/acme/widgets/pulls/7/comments --jq '.[].html_url'`)).toBe(false)
  expect(isGhCommentWrite(`gh pr view 7 --comments`)).toBe(false)
})

test("the ids come from a line that is only the address, or the JSON's own html_url", () => {
  expect(postedRefsIn(`${PR}#issuecomment-123\n`)).toEqual(["issuecomment-123"])
  expect(postedRefsIn(JSON.stringify({ id: 9, html_url: `${PR}#discussion_r456`, body: `see ${PR}#issuecomment-1` }))).toEqual(["discussion_r456"])
  expect(postedRefsIn(`${PR}#pullrequestreview-77`)).toEqual(["pullrequestreview-77"])
  // Quoted inside other text: not ours.
  expect(postedRefsIn(`Replied to ${PR}#issuecomment-123 earlier`)).toEqual([])
  expect(postedRefsIn(`${PR}/files`)).toEqual([])
})

test("the watch books a write's result, not a read's, nor a failed write", () => {
  const book = createPostedBook()
  const watch = createPostedWatch(book)
  const tool = (id: string, input: string) => watch.step({ kind: "tool", toolUseId: id, name: "Bash", category: "command", input, helper: null })
  const result = (id: string, output: string, error = false) => watch.step({ kind: "result", toolUseId: id, output, error, helper: null })
  tool("t1", `gh api repos/acme/widgets/pulls/7/comments --jq '.[].html_url'`)
  result("t1", `${PR}#discussion_r1\n${PR}#discussion_r2`)
  tool("t2", `gh pr comment 7 --body "on it"`)
  result("t2", `${PR}#issuecomment-3`, true)
  tool("t3", `gh api repos/acme/widgets/pulls/7/comments/1/replies -f body=fixed`)
  result("t3", JSON.stringify({ html_url: `${PR}#discussion_r4` }))
  expect(["discussion_r1", "discussion_r2", "issuecomment-3", "discussion_r4"].filter((ref) => book.has(ref))).toEqual(["discussion_r4"])
})

test("the book keeps the newest ids and saves only on change", () => {
  const save = vi.fn()
  const book = createPostedBook([], save)
  book.add(["issuecomment-1", "not-a-ref"])
  book.add(["issuecomment-1"])
  expect(save).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenLastCalledWith(["issuecomment-1"])
  book.add(Array.from({ length: MAX_POSTED }, (_, n) => `discussion_r${n}`))
  expect(book.has("issuecomment-1")).toBe(false)
  expect(book.has(`discussion_r${MAX_POSTED - 1}`)).toBe(true)
})

test("the posted ids survive a restart; a broken file starts empty", async () => {
  const book = await openPostedBook(dir)
  book.add(["issuecomment-5"])
  await vi.waitFor(async () => expect(parsePostedFile(await readFile(path.join(dir, POSTED_FILE), "utf8"))).toEqual(["issuecomment-5"]))
  expect((await openPostedBook(dir)).has("issuecomment-5")).toBe(true)
  await writeFile(path.join(dir, POSTED_FILE), "garbage")
  expect((await openPostedBook(dir)).has("issuecomment-5")).toBe(false)
  expect(parsePostedFile(JSON.stringify({ version: 2, ids: ["issuecomment-5"] }))).toEqual([])
})
