import { mkdir, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { leadLimitsOf } from "../../src/server/lead/leadLimits.js"
import { leadNotesFolder, MAX_PROMPT_MEMORY, memoryForPrompt, readLeadMemory } from "../../src/server/lead/leadMemory.js"
import { makeTempDir } from "./tempDir.js"

test("only the lead has the lead's limits; a normal agent never does", () => {
  let lead: string | null = "w1:p1"
  const limits = leadLimitsOf(() => lead)
  expect(limits("w1:p1")).toEqual({ mode: "ask", readOnly: true })
  expect(limits("w1:p2")).toBeNull()
  lead = null
  expect(limits("w1:p1")).toBeNull()
  expect(limits("")).toBeNull()
})

test("memory keeps the newest part", () => {
  const kept = memoryForPrompt(`FIRST${"x".repeat(MAX_PROMPT_MEMORY)}new`)
  expect(kept.startsWith("[older notes left out]")).toBe(true)
  expect(kept).not.toContain("FIRST")
  expect(kept.endsWith("new")).toBe(true)
  expect(memoryForPrompt("  short \n")).toBe("short")
})

test("the lead's notes are read from people/<id>/memory.md; missing or odd gives nothing", async () => {
  const dir = await makeTempDir("got6-lead-memory-")
  expect(await readLeadMemory(dir, null)).toBe("")
  expect(await readLeadMemory(dir, "abc123abc123")).toBe("")
  await mkdir(path.join(dir, "people", "abc123abc123"), { recursive: true })
  await writeFile(path.join(dir, "people", "abc123abc123", "memory.md"), "Small PRs.")
  expect(await readLeadMemory(dir, "abc123abc123")).toBe("Small PRs.")
  expect(await readLeadMemory(dir, "../etc")).toBe("")
  expect(leadNotesFolder(dir, "../x")).toBeNull()
  await mkdir(path.join(dir, "people", "dirid"), { recursive: true })
  await symlink(path.join(dir, "nowhere"), path.join(dir, "people", "dirid", "memory.md")).catch(() => undefined)
  expect(await readLeadMemory(dir, "dirid")).toBe("")
  await writeFile(path.join(dir, "people.json"), "{ not json")
})
