import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { claudeAllowRule, claudeAllowRuleArgs, isClaudeAllowRule } from "../../src/server/engine/claude/allowRule.js"
import { claudeMergeArgs, parseClaudePermission } from "../../src/server/engine/claude/claudeHeadless.js"
import { MAX_ALLOW_RULES, openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { createPermissionRequests, parseDecision } from "../../src/server/permissions/permissions.js"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-allow-rules-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("a simple test, build or type check command gets a narrow rule", () => {
  expect(claudeAllowRule("Bash", "npm test")).toBe("Bash(npm test:*)")
  expect(claudeAllowRule("Bash", "  npm test -- --run  ")).toBe("Bash(npm test:*)")
  expect(claudeAllowRule("Bash", "pnpm run lint")).toBe("Bash(pnpm run lint:*)")
  expect(claudeAllowRule("Bash", "npx vitest run tests/a.test.ts")).toBe("Bash(npx vitest:*)")
  expect(claudeAllowRule("Bash", "python -m pytest -x")).toBe("Bash(python -m pytest:*)")
  expect(claudeAllowRule("Bash", "cargo test")).toBe("Bash(cargo test:*)")
  expect(claudeAllowRule("Bash", "git status")).toBe("Bash(git status:*)")
})

test("risky, unknown or compound commands are Allow once only", () => {
  for (const command of [
    "git push origin main",
    "rm -rf build",
    "npm run release",
    "npm run publish",
    "npm run deploy",
    "pnpm run clean",
    "git merge main",
    "git reset --hard",
    "cargo test --force",
    "npm test -f",
    "npm test && rm -rf /",
    "npm test; curl x",
    "npm test | tee out",
    "npm test > out.txt",
    "npm test $(whoami)",
    'npm test "a b"',
    "npm test\nrm -rf /",
    "npm run",
    "npm run lint:keys",
    "npm test -- --token abc",
    "cat .env",
    "pytest tests/test_secrets.py",
    "npm install",
    "node script.js",
    "make test",
    "git diff",
    "",
  ])
    expect(claudeAllowRule("Bash", command), command).toBeNull()
  expect(claudeAllowRule("Edit", "npm test")).toBeNull()
  expect(claudeAllowRule("Bash", 42)).toBeNull()
})

test("only rules it would make itself are used at start; never bare Bash or Bash(*)", () => {
  expect(isClaudeAllowRule("Bash(npm test:*)")).toBe(true)
  for (const rule of ["Bash", "Bash(*)", "Bash(:*)", "Bash(rm:*)", "Bash(npm test)", "Bash(npm test:*) ", "Read(/**)", "Bash(git push:*)"]) expect(isClaudeAllowRule(rule), rule).toBe(false)
  expect(claudeAllowRuleArgs(["Bash(npm test:*)", "Bash(*)", "Bash(npm test:*)", "Bash(cargo test:*)"])).toEqual(["--allowedTools", "Bash(npm test:*),Bash(cargo test:*)"])
  expect(claudeAllowRuleArgs(["Bash"])).toEqual([])
  // Joined with the other allowed tools into one --allowedTools.
  expect(claudeMergeArgs(["--allowedTools", "mcp__got6__ask_owner", ...claudeAllowRuleArgs(["Bash(npm test:*)"])])).toEqual(["--allowedTools", "mcp__got6__ask_owner,Bash(npm test:*)"])
})

test("the ask carries the rule; the card copies it; always is a decision", () => {
  expect(parseClaudePermission({ tool_name: "Bash", input: { command: "npm test" } })).toMatchObject({ rule: "Bash(npm test:*)" })
  expect(parseClaudePermission({ tool_name: "Bash", input: { command: "git push" } })).not.toHaveProperty("rule")
  const requests = createPermissionRequests()
  void requests.ask("p1", { toolName: "Bash", description: "npm test", rule: "Bash(npm test:*)" })
  expect(requests.pending()[0]).toMatchObject({ rule: "Bash(npm test:*)" })
  requests.cancelAll()
  expect(parseDecision({ decision: "always" })).toBe("always")
  expect(parseDecision({ decision: "forever" })).toBeNull()
})

test("rules are kept per space, once each, and a hand-edited bad one is dropped", async () => {
  const space = { id: "w1", label: "alpha" }
  const homes = await openSpaceHomes(dir)
  expect(homes.allowRules(space)).toEqual([])
  await homes.addAllowRule(space, "Bash(npm test:*)")
  await homes.addAllowRule(space, "Bash(npm test:*)")
  await homes.addAllowRule(space, "Bash(cargo test:*)")
  await expect(homes.addAllowRule(space, "a,b")).rejects.toThrow()
  expect(homes.allowRules({ id: "w2", label: "beta" })).toEqual([])
  expect((await openSpaceHomes(dir)).allowRules(space)).toEqual(["Bash(npm test:*)", "Bash(cargo test:*)"])
  await homes.removeAllowRule(space, "Bash(npm test:*)")
  expect(homes.allowRules(space)).toEqual(["Bash(cargo test:*)"])
  // The last rule gone and nothing else stored: the entry goes.
  await homes.removeAllowRule(space, "Bash(cargo test:*)")
  expect(JSON.parse(await readFile(path.join(dir, "spaces.json"), "utf8"))).not.toContainEqual(expect.objectContaining({ workspaceId: "w1" }))

  const file = path.join(dir, "spaces.json")
  const many = Array.from({ length: MAX_ALLOW_RULES + 5 }, (_, index) => `Bash(npm run s${index}:*)`)
  await writeFile(file, JSON.stringify([{ workspaceId: "w1", label: "alpha", path: null, allowRules: ["Bash(npm test:*)", "bad\nrule", 7, ...many] }]))
  const reread = (await openSpaceHomes(dir)).allowRules(space)
  expect(reread).toHaveLength(MAX_ALLOW_RULES)
  expect(reread).not.toContain("bad\nrule")
})
