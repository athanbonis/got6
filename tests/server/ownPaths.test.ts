import { existsSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { readOwnChangelog } from "../../src/server/updates/changelogRoutes.js"
import { APP_ROOT } from "../../src/server/extensions/extensionRoutes.js"
import { COMPACT_HOOK_SCRIPT, DEFAULT_HOOK_SCRIPTS, QUEUE_HOOK_SCRIPT } from "../../src/server/engine/claude/installHook.js"

// Paths built from import.meta.url break silently when a file moves to another folder.

test("the hook scripts named for Claude runs exist", () => {
  const scripts = [...Object.values(DEFAULT_HOOK_SCRIPTS), COMPACT_HOOK_SCRIPT, QUEUE_HOOK_SCRIPT]
  expect(scripts.length).toBeGreaterThan(5)
  for (const script of scripts) {
    expect(script.split(path.sep).join("/")).toMatch(/\/src\/hook\/[^/]+\.mjs$/)
    expect(existsSync(script), script).toBe(true)
  }
})

test("Got6's own CHANGELOG.md is found", async () => {
  const text = await readOwnChangelog()
  expect(text).toMatch(/^#/m)
})

test("the app root holds package.json and extensions/", () => {
  expect(existsSync(path.join(APP_ROOT, "package.json"))).toBe(true)
  expect(existsSync(path.join(APP_ROOT, "extensions"))).toBe(true)
})
