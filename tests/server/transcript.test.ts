import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { claudeSessionExists } from "../../src/server/engine/claude/resumeSession.js"
import { claudeProjectKey, copyClaudeSessions, readLastAssistantText, readTranscript } from "../../src/server/engine/claude/transcript.js"

const fixture = fileURLToPath(new URL("../fixtures/session.jsonl", import.meta.url))

test("last assistant text", async () => {
  expect(await readLastAssistantText(fixture)).toBe("Ready: fixture done")
})
test("transcript is simplified and skips bad lines", async () => {
  const items = await readTranscript(fixture)
  expect(items.map(i => i.role)).toEqual(["user", "assistant", "tool", "assistant"])
  expect(items[2].text).toBe("Bash")
})
test("missing file", async () => {
  expect(await readLastAssistantText("nope.jsonl")).toBeNull()
  expect(await readTranscript("nope.jsonl")).toEqual([])
})

test("after a folder moved, its saved sessions are copied to the new name; nothing is moved or overwritten", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "got6-sessions-"))
  try {
    const projects = path.join(home, ".claude", "projects")
    const from = path.join(home, "Projects", "acme", "shop")
    const to = path.join(home, "Got6", "acme", "shop")
    const own = claudeProjectKey(from)
    const tree = `${own}--claude-worktrees-a`
    for (const name of [own, tree, claudeProjectKey(path.join(home, "other"))]) {
      await mkdir(path.join(projects, name), { recursive: true })
      await writeFile(path.join(projects, name, "s.jsonl"), `${name}\n`)
    }
    await mkdir(path.join(projects, claudeProjectKey(to)), { recursive: true })
    await writeFile(path.join(projects, claudeProjectKey(to), "s.jsonl"), "kept\n")
    expect(await copyClaudeSessions(path.join(home, ".claude"), from, to)).toBe(2)
    expect(await readFile(path.join(projects, claudeProjectKey(to), "s.jsonl"), "utf8")).toBe("kept\n")
    expect(await readFile(path.join(projects, `${claudeProjectKey(to)}--claude-worktrees-a`, "s.jsonl"), "utf8")).toBe(`${tree}\n`)
    expect(await readFile(path.join(projects, own, "s.jsonl"), "utf8")).toBe(`${own}\n`)
    expect((await readdir(projects)).length).toBe(5)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("sessions are copied inside the given config folder, not ~/.claude", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "got6-sessions-"))
  try {
    const configDir = path.join(home, "other-config")
    const from = path.join(home, "a")
    const to = path.join(home, "b")
    await mkdir(path.join(configDir, "projects", claudeProjectKey(from)), { recursive: true })
    await writeFile(path.join(configDir, "projects", claudeProjectKey(from), "s.jsonl"), "x\n")
    expect(await copyClaudeSessions(path.join(home, ".claude"), from, to)).toBe(0)
    expect(await copyClaudeSessions(configDir, from, to)).toBe(1)
    expect(await readFile(path.join(configDir, "projects", claudeProjectKey(to), "s.jsonl"), "utf8")).toBe("x\n")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a session is found by its id under any project folder of the config folder; links, bad ids and other names are not", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "got6-exists-"))
  try {
    await mkdir(path.join(home, "projects", "-work-a"), { recursive: true })
    await writeFile(path.join(home, "projects", "-work-a", "abc-1.jsonl"), "{}\n")
    await mkdir(path.join(home, "projects", "-work-b", "dir.jsonl"), { recursive: true })
    expect(await claudeSessionExists(home, "abc-1")).toBe(true)
    expect(await claudeSessionExists(home, "abc-2")).toBe(false)
    expect(await claudeSessionExists(home, "dir")).toBe(false)
    expect(await claudeSessionExists(home, "../projects/-work-a/abc-1")).toBe(false)
    expect(await claudeSessionExists(path.join(home, "none"), "abc-1")).toBe(false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
