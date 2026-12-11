import { mkdir, rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { adapterFor, claudeIntegrationArgs, startOptionsHelp } from "../../src/server/engine/adapters.js"
import { createIntegrationGrants, grantedArgs, parseSpaceLimits, spaceLimitArgs, vetLimits } from "../../src/server/extensions/integrationGrants.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { makeTempDir } from "./tempDir.js"

const RULES = "Bash(git push:*),Bash(npm:*),PowerShell(git * push *)"

describe("claudeIntegrationArgs", () => {
  test("takes only options that tighten a session", () => {
    expect(claudeIntegrationArgs(["--setting-sources", "user", "--disallowedTools", RULES])).toEqual(["--setting-sources", "user", "--disallowedTools", RULES])
    expect(claudeIntegrationArgs(["--permission-mode", "plan"])).toEqual(["--permission-mode", "plan"])
    expect(claudeIntegrationArgs(["--permission-mode", "default"])).toEqual(["--permission-mode", "default"])
    expect(claudeIntegrationArgs([])).toEqual([])
    expect(adapterFor("claude")?.integrationArgs).toBe(claudeIntegrationArgs)
    expect(startOptionsHelp()).toContainEqual({ kind: "Claude", text: "--disallowedTools <tools>, --permission-mode plan|default, --setting-sources user" })
  })

  test("refuses anything else, loosening ones included", () => {
    for (const args of [
      ["--allowedTools", "Read"],
      ["--permission-mode", "acceptEdits"],
      ["--setting-sources", "project"],
      ["--setting-sources", "user,local"],
      ["--dangerously-skip-permissions"],
      ["--append-system-prompt", "x"],
      ["--mcp-config", "x.json"],
      ["--permission-mode", "bypassPermissions"],
      ["--setting-sources", "user,remote"],
      ["--setting-sources", "user", "--setting-sources", "project"],
      ["--disallowedTools", "--dangerously-skip-permissions"],
      ["--disallowedTools", ""],
      ["--disallowedTools", "Bash(x)\nrm"],
      ["--setting-sources=user"],
    ]) {
      expect(claudeIntegrationArgs(args)).toBeNull()
    }
  })
})

describe("grants", () => {
  let dir = ""
  beforeEach(async () => {
    dir = await makeTempDir("got6-grants-")
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("name one folder for a short while", async () => {
    const folder = path.join(dir, "pr-1")
    const other = path.join(dir, "other")
    await mkdir(folder)
    await mkdir(other)
    let now = 0
    const grants = createIntegrationGrants({ now: () => now, ttlMs: 1000 })
    const token = grants.issue({ folder, agent: "claude", args: ["--setting-sources", "user"], source: "sample review" })
    expect(await grants.find(token, folder)).toEqual({ folder, agent: "claude", args: ["--setting-sources", "user"], source: "sample review" })
    expect(await grants.find(token, other)).toBeNull()
    expect(await grants.find("0".repeat(32), folder)).toBeNull()
    expect(await grants.find({}, folder)).toBeNull()
    now = 1000
    expect(await grants.find(token, folder)).toBeNull()
  })

  test("revoked one at a time, or all of one source", async () => {
    const grants = createIntegrationGrants()
    const one = grants.issue({ folder: dir, agent: "claude", args: [], source: "sample open" })
    const two = grants.issue({ folder: dir, agent: "claude", args: [], source: "sample fix" })
    const other = grants.issue({ folder: dir, agent: "claude", args: [], source: "samples open" })
    grants.revoke(one)
    expect(await grants.find(one, dir)).toBeNull()
    expect(await grants.find(two, dir)).not.toBeNull()
    grants.revokeWhere((grant) => grant.source.startsWith("sample "))
    expect(await grants.find(two, dir)).toBeNull()
    expect(await grants.find(other, dir)).not.toBeNull()
  })

  test("arguments go only to the agent they are for, through its adapter", () => {
    const grant = { folder: dir, agent: "claude", args: ["--setting-sources", "user"] }
    expect(grantedArgs(grant, "claude", claudeIntegrationArgs)).toEqual({ ok: true, args: ["--setting-sources", "user"], dropped: false })
    expect(grantedArgs(grant, "codex", undefined)).toEqual({ ok: true, args: [], dropped: true })
    expect(grantedArgs(grant, "claude", undefined)).toEqual({ ok: true, args: [], dropped: true })
    expect(grantedArgs({ ...grant, args: ["--mcp-config", "x"] }, "claude", claudeIntegrationArgs)).toEqual({ ok: false, error: "refused" })
    expect(grantedArgs({ ...grant, args: [] }, "codex", undefined)).toEqual({ ok: true, args: [], dropped: false })
  })

  test("spaces.json keeps a space's limits across a restart and a new home folder", async () => {
    const space = { id: "w3", label: "web PR 7" }
    const limits = { source: "sample review", agent: "claude", args: ["--setting-sources", "user"] }
    const homes = await openSpaceHomes(dir)
    await homes.setLimits(space, limits)
    await homes.set(space, dir)
    const reopened = await openSpaceHomes(dir)
    expect(reopened.limits(space)).toEqual(limits)
    expect(reopened.limits({ id: "w3", label: "other" })).toBeNull()
    await reopened.setLimits(space, null)
    expect((await openSpaceHomes(dir)).limits(space)).toBeNull()
  })

  test("what a space keeps: only adapter-accepted arguments, and only a sane shape from the file", () => {
    const grant = { folder: dir, agent: "claude", args: ["--setting-sources", "user"], source: "sample review" }
    expect(vetLimits(grant, claudeIntegrationArgs)).toEqual({ source: "sample review", agent: "claude", args: ["--setting-sources", "user"] })
    expect(vetLimits({ ...grant, args: ["--mcp-config", "x"] }, claudeIntegrationArgs)).toBeNull()
    expect(vetLimits({ ...grant, args: [] }, claudeIntegrationArgs)).toBeNull()
    expect(vetLimits(grant, undefined)).toBeNull()
    expect(parseSpaceLimits({ source: "x", agent: "claude", args: ["a"] })).toEqual({ source: "x", agent: "claude", args: ["a"] })
    for (const bad of [null, [], { source: "", agent: "claude", args: ["a"] }, { source: "x", agent: "Claude!", args: ["a"] }, { source: "x", agent: "claude", args: [] }, { source: "x", agent: "claude", args: [1] }]) {
      expect(parseSpaceLimits(bad)).toBeNull()
    }
    expect(spaceLimitArgs(null, "claude", claudeIntegrationArgs)).toEqual([])
    expect(spaceLimitArgs({ source: "x", agent: "claude", args: ["--setting-sources", "user"] }, "claude", claudeIntegrationArgs)).toEqual(["--setting-sources", "user"])
    expect(spaceLimitArgs({ source: "x", agent: "claude", args: ["--mcp-config", "x"] }, "claude", claudeIntegrationArgs)).toBeNull()
  })
})
