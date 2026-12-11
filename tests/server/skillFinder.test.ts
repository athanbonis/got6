import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { makeTempDir, removeTempDir } from "./tempDir.js"
import { afterEach, beforeEach, expect, test } from "vitest"
import { claudeListSkills, claudeSkillCommand } from "../../src/server/engine/adapters.js"
import { skillFound } from "../../src/server/gates/gateSources.js"
import { findSkill } from "../../src/server/engine/skillFinder.js"

let home: string

beforeEach(async () => {
  home = await makeTempDir("standup-skill-")
})
afterEach(async () => {
  await removeTempDir(home)
})

async function skillWith(name: string, description: string, ...parts: string[]): Promise<void> {
  const dir = path.join(home, ...parts)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n`)
}

async function skillAt(...parts: string[]): Promise<void> {
  await skillWith("x", "", ...parts)
}

test("finds nothing when nothing is installed", async () => {
  expect(await findSkill("demo-skill", { direct: [path.join(home, "none")], nested: [path.join(home, "none")] })).toBeNull()
  expect(await claudeSkillCommand(home)("demo-skill")).toBeNull()
})

test("a user skill runs as /name", async () => {
  await skillAt(".claude", "skills", "demo-skill")
  expect(await claudeSkillCommand(home)("demo-skill")).toBe("/demo-skill")
})

test("an installed plugin's skill runs as /plugin:name", async () => {
  await skillAt(".claude", "plugins", "cache", "market", "demo-plugin", "1.0.0", "skills", "demo-skill")
  expect(await claudeSkillCommand(home)("demo-skill")).toBe("/demo-plugin:demo-skill")
})

test("a marketplace copy alone does not count, nor a folder without SKILL.md", async () => {
  await skillAt(".claude", "plugins", "marketplaces", "market", "plugins", "demo-plugin", "skills", "demo-skill")
  await mkdir(path.join(home, ".claude", "skills", "demo-skill"), { recursive: true })
  expect(await claudeSkillCommand(home)("demo-skill")).toBeNull()
})

test("installed skills are listed with their declared name and real command, and fill slots by what they say", async () => {
  await skillWith("code-review", "Review the diff", ".claude", "plugins", "cache", "market", "acme", "1.0.0", "skills", "code-review")
  await skillWith("code-review", "Review the diff", ".claude", "plugins", "cache", "market", "acme", "1.1.0", "skills", "code-review")
  await skillWith("deploy", "Ship it to production", ".claude", "skills", "deploy")
  await skillWith("pre-pr", "Check the branch", ".claude", "skills", "pre-pr")
  const listed = await claudeListSkills(home)()
  expect(listed.map((skill) => skill.command).sort()).toEqual(["/acme:code-review", "/deploy", "/pre-pr"])
  const found = skillFound(listed).sort((a, b) => JSON.stringify(a.source).localeCompare(JSON.stringify(b.source)))
  expect(found).toEqual([
    { slot: "review", source: { kind: "skill", name: "code-review", command: "/acme:code-review" } },
    { slot: "review", source: { kind: "skill", name: "pre-pr", command: "/pre-pr" } },
  ])
})

test("a plugin whose folder name is not a plain command name is not listed", async () => {
  await skillWith("code-review", "Review the diff", ".claude", "plugins", "cache", "market", "bad plugin;x", "1.0.0", "skills", "code-review")
  await skillWith("code-review", "Review the diff", ".claude", "plugins", "cache", "market", "acme", "1.0.0", "skills", "code-review")
  expect((await claudeListSkills(home)()).map((skill) => skill.command)).toEqual(["/acme:code-review"])
})

test("nothing is listed when nothing is installed", async () => {
  expect(await claudeListSkills(home)()).toEqual([])
})
