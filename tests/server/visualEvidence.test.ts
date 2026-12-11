import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { GhRunner } from "../../src/server/core/gh.js"
import { countReportShots, prBodyHasScreenshots, readVisualEvidence } from "../../src/server/gates/visualEvidence.js"

let dir = ""
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "visual-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function shot(...parts: string[]): Promise<void> {
  const file = path.join(dir, ".superpowers", "design", "reports", ...parts)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, "x")
}

test("counts the images in the branch's report folder, nested or flattened, and the PR's", async () => {
  await shot("feat", "visual", "before.png")
  await shot("feat", "visual", "sub", "after.webp")
  await shot("feat", "visual", "index.html")
  await shot("feat-visual", "extra.jpg")
  await shot("12", "pr.png")
  await shot("other", "no.png")
  expect(await countReportShots(dir, "feat/visual", 12)).toBe(4)
  expect(await countReportShots(dir, "feat/visual", null)).toBe(3)
  expect(await countReportShots(dir, "other", null)).toBe(1)
})

test("no reports folder, or no matching one: zero", async () => {
  expect(await countReportShots(dir, "feat/x", 3)).toBe(0)
  await shot("other", "a.png")
  expect(await countReportShots(dir, "feat/x", 3)).toBe(0)
  expect(await countReportShots(dir, null, null)).toBe(0)
})

test("a branch name cannot climb out of the reports folder", async () => {
  await writeFile(path.join(dir, "secret.png"), "x")
  expect(await countReportShots(dir, "../../..", null)).toBe(0)
})

const body = (text: string): GhRunner => async () => ({ code: 0, stdout: JSON.stringify({ body: text }), stderr: "", missing: false })

test("the PR body is read with gh; a screenshot link counts", async () => {
  expect(await prBodyHasScreenshots(body("Screenshots: https://x.dev/screenshots/"), { org: "o", repo: "r" }, 5)).toBe(true)
  expect(await prBodyHasScreenshots(body("nothing here"), { org: "o", repo: "r" }, 5)).toBe(false)
})

test("gh missing, failing or odd output: no link, no error", async () => {
  const spec = { org: "o", repo: "r" }
  expect(await prBodyHasScreenshots(async () => ({ code: 1, stdout: "", stderr: "x", missing: false }), spec, 5)).toBe(false)
  expect(await prBodyHasScreenshots(async () => ({ code: 0, stdout: "", stderr: "", missing: true }), spec, 5)).toBe(false)
  expect(await prBodyHasScreenshots(async () => ({ code: 0, stdout: "not json", stderr: "", missing: false }), spec, 5)).toBe(false)
  expect(
    await prBodyHasScreenshots(async () => {
      throw new Error("boom")
    }, spec, 5),
  ).toBe(false)
})

test("evidence joins both sources; without a PR or gh there is no link", async () => {
  await shot("feat-x", "a.png")
  const input = { folder: dir, branch: "feat-x", pr: { number: 9, title: "t", url: "u", isDraft: false }, spec: { org: "o", repo: "r" }, gh: body("https://x.dev/screenshots") }
  expect(await readVisualEvidence(input)).toEqual({ reportShots: 1, prLink: true })
  expect(await readVisualEvidence({ ...input, pr: null })).toEqual({ reportShots: 1, prLink: false })
  expect(await readVisualEvidence({ ...input, gh: null })).toEqual({ reportShots: 1, prLink: false })
})
