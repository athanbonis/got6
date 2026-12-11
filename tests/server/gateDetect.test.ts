import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import { hookFound, readRepoChecks, repoSkillFound, skillSlots, stepSlots } from "../../src/server/gates/gateDetect.js"
import { parseSkillMeta } from "../../src/server/engine/skillFinder.js"
import { workflowFound } from "../../src/server/gates/gateSources.js"
import { planGate, DEFAULT_SLOT_SETTINGS } from "../../src/shared/qualityGate.js"

test("a skill's slots come from its name and description", () => {
  expect(skillSlots("sec-scan", "Scan the diff for vulnerabilities")).toEqual(["security"])
  expect(skillSlots("run-tests", "Run the unit tests")).toEqual(["tests"])
  expect(skillSlots("deploy", "Ship it")).toEqual([])
})

test("skill front matter is read", () => {
  expect(parseSkillMeta("---\nname: sec-scan\ndescription: \"Find secrets\"\n---\nbody")).toEqual({ name: "sec-scan", description: "Find secrets" })
  expect(parseSkillMeta("no front matter")).toBeNull()
})

test("repo skills fill slots, by what they declare", () => {
  const found = repoSkillFound([{ dir: "sec-scan", text: "---\nname: sec-scan\ndescription: security review of the diff\n---" }], async () => null)
  return found.then((list) => {
    expect(list.map((entry) => entry.source)).toEqual([{ kind: "skill", name: "sec-scan", command: "/sec-scan" }])
    expect(list[0]?.slot).toBe("security")
  })
})

test("steps are matched by tool, and a secrets reference is not a scan", () => {
  expect(stepSlots("run: pnpm test\nrun: npx eslint .").sort()).toEqual(["health", "tests"])
  expect(stepSlots("uses: github/codeql-action/analyze@v3")).toEqual(["security"])
  expect(stepSlots("env:\n  TOKEN: ${{ secrets.TOKEN }}")).toEqual([])
})

test("hooks fill slots with a hook source", () => {
  const found = hookFound([{ name: "husky pre-commit", text: "pnpm test\ngitleaks protect" }, { name: "lefthook", text: "pre-commit:\n  commands:\n    lint:\n      run: ruff check" }])
  expect(found.map((entry) => `${entry.slot}:${entry.source.kind}`).sort()).toEqual(["health:hook", "security:hook", "tests:hook"])
})

test("a workflow's steps fill slots even when its name says nothing", () => {
  const found = workflowFound([{ file: "main.yml", text: "name: Main\njobs:\n  a:\n    steps:\n      - run: pnpm test\n      - uses: trufflesecurity/trufflehog@main" }])
  expect(found.map((entry) => entry.slot).sort()).toEqual(["security", "tests"])
})

test("a slot the repo fills is never run by Got6, honoring the setting", () => {
  const found = [{ slot: "tests" as const, source: { kind: "hook" as const, name: "husky pre-commit" } }]
  const company = planGate({ size: "big", found, settings: DEFAULT_SLOT_SETTINGS }).find((plan) => plan.slot === "tests")
  expect(company).toMatchObject({ got6: false, ask: [] })
  const got6 = planGate({ size: "big", found, settings: { ...DEFAULT_SLOT_SETTINGS, tests: "got6" } }).find((plan) => plan.slot === "tests")
  expect(got6?.ask).toEqual([{ kind: "got6" }])
  const both = planGate({ size: "big", found, settings: { ...DEFAULT_SLOT_SETTINGS, tests: "both" } }).find((plan) => plan.slot === "tests")
  expect(both?.company).toHaveLength(1)
  expect(both?.ask).toEqual([{ kind: "got6" }])
})

test("readRepoChecks reads skills and hooks from a checkout", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "detect-"))
  try {
    await mkdir(path.join(dir, ".claude", "skills", "sec-scan"), { recursive: true })
    await writeFile(path.join(dir, ".claude", "skills", "sec-scan", "SKILL.md"), "---\nname: sec-scan\ndescription: security scan\n---\n")
    await mkdir(path.join(dir, ".husky"), { recursive: true })
    await writeFile(path.join(dir, ".husky", "pre-commit"), "pnpm test\n")
    await writeFile(path.join(dir, ".pre-commit-config.yaml"), "repos:\n- repo: https://example.com/gitleaks\n  hooks:\n  - id: gitleaks\n")
    await mkdir(path.join(dir, ".git", "hooks"), { recursive: true })
    await writeFile(path.join(dir, ".git", "hooks", "pre-push.sample"), "pnpm test\n")
    const read = await readRepoChecks(dir)
    expect(read.skills.map((entry) => entry.dir)).toEqual(["sec-scan"])
    expect(read.hooks.map((entry) => entry.name).sort()).toEqual(["husky pre-commit", "pre-commit"])
    expect(await readRepoChecks("relative")).toEqual({ skills: [], hooks: [] })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a repo skill name that isn't a plain command name is ignored", () => {
  expect(parseSkillMeta("---\nname: run tests; rm -rf ~\ndescription: tests\n---")).toBeNull()
  expect(parseSkillMeta("---\nname: /tests\ndescription: tests\n---")).toBeNull()
  expect(parseSkillMeta("---\nname: team:run-tests_2\ndescription: tests\n---")).toEqual({ name: "team:run-tests_2", description: "tests" })
})
