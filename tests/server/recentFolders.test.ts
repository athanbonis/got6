import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { claudeRecentFolders, cwdFromHead } from "../../src/server/engine/claude/recentFolders.js"
import { codexRecentFolders, cwdFromMeta } from "../../src/server/engine/codex/recentFolders.js"

let home: string
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "got6-recent-"))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const at = (file: string, ms: number) => utimes(file, ms / 1000, ms / 1000)

test("claude: cwd from the first line that has one; cut or relative lines are skipped", () => {
  expect(cwdFromHead('{"type":"summary"}\n{"cwd":"rel/x"}\n{"cwd":"/work/shop","message":{}}\n{"cwd":"/other"}')).toBe("/work/shop")
  expect(cwdFromHead('{"cwd":"/work/sh')).toBeNull()
  expect(cwdFromHead("")).toBeNull()
})

test("claude: the newest session per project folder, since the cutoff; links are not followed", async () => {
  const projects = path.join(home, ".claude", "projects")
  await mkdir(path.join(projects, "-work-shop"), { recursive: true })
  await mkdir(path.join(projects, "-work-old"), { recursive: true })
  await writeFile(path.join(projects, "-work-shop", "a.jsonl"), '{"cwd":"/work/shop"}\n')
  await writeFile(path.join(projects, "-work-shop", "b.jsonl"), '{"cwd":"/work/shop/web"}\n')
  await writeFile(path.join(projects, "-work-old", "a.jsonl"), '{"cwd":"/work/old"}\n')
  await at(path.join(projects, "-work-shop", "a.jsonl"), 5_000_000)
  await at(path.join(projects, "-work-shop", "b.jsonl"), 6_000_000)
  await at(path.join(projects, "-work-old", "a.jsonl"), 1_000_000)
  await mkdir(path.join(home, "elsewhere"))
  await writeFile(path.join(home, "elsewhere", "x.jsonl"), '{"cwd":"/secret"}\n')
  await symlink(path.join(home, "elsewhere", "x.jsonl"), path.join(projects, "-work-old", "z.jsonl"))
  const found = await claudeRecentFolders({ env: {}, homedir: home }, 2_000_000)
  expect(found).toEqual([{ folder: "/work/shop/web", agent: "Claude Code", lastUsed: 6_000_000, session: { kind: "claude", id: "b" } }])
})

test("claude: CLAUDE_CONFIG_DIR is used when set; a missing folder finds nothing", async () => {
  expect(await claudeRecentFolders({ env: { CLAUDE_CONFIG_DIR: path.join(home, "none") }, homedir: home }, 0)).toEqual([])
  const projects = path.join(home, "cfg", "projects", "-p")
  await mkdir(projects, { recursive: true })
  await writeFile(path.join(projects, "s.jsonl"), '{"cwd":"/p"}\n')
  expect((await claudeRecentFolders({ env: { CLAUDE_CONFIG_DIR: path.join(home, "cfg") }, homedir: home }, 0)).map((f) => f.folder)).toEqual(["/p"])
})

test("codex: cwd only from a session_meta first line", () => {
  expect(cwdFromMeta('{"type":"session_meta","payload":{"cwd":"/work/api","git":{}}}\n{"type":"x"}')).toBe("/work/api")
  expect(cwdFromMeta('{"payload":{"cwd":"/work/api"}}')).toBe("/work/api")
  expect(cwdFromMeta('{"type":"response_item","payload":{"cwd":"/work/api"}}')).toBeNull()
  expect(cwdFromMeta('{"type":"session_meta","payload":{"cwd":"rel"}}')).toBeNull()
  expect(cwdFromMeta("not json")).toBeNull()
})

test("codex: walks dated folders newest first and stops before the cutoff", async () => {
  const sessions = path.join(home, "cx", "sessions")
  const day = (y: string, m: string, d: string) => path.join(sessions, y, m, d)
  await mkdir(day("2026", "12", "14"), { recursive: true })
  await mkdir(day("2026", "01", "02"), { recursive: true })
  const recent = path.join(day("2026", "12", "14"), "rollout-2026-12-14T10-00-00-abc.jsonl")
  await writeFile(recent, '{"type":"session_meta","payload":{"cwd":"/work/api"}}\n')
  await writeFile(path.join(day("2026", "12", "14"), "notes.txt"), "{}")
  await writeFile(path.join(day("2026", "01", "02"), "rollout-2026-01-02T10-00-00-old.jsonl"), '{"type":"session_meta","payload":{"cwd":"/work/old"}}\n')
  const t = Date.UTC(2026, 11, 14, 10)
  await at(recent, t)
  const found = await codexRecentFolders({ env: { CODEX_HOME: path.join(home, "cx") }, homedir: home }, Date.UTC(2026, 10, 1))
  expect(found).toEqual([{ folder: "/work/api", agent: "Codex", lastUsed: t }])
})
