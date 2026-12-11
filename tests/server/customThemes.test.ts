import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { MAX_CUSTOM_THEMES, MAX_DRAFTS, type CustomTheme } from "../../src/shared/customThemes.js"
import { themeById, type ThemeTokens } from "../../src/shared/themes.js"
import { createMemoryCustomThemes, openCustomThemes } from "../../src/server/settings/customThemes.js"

function tokens(): ThemeTokens {
  const found = themeById("forest")
  if (found === null) throw new Error("forest is missing")
  return found.tokens
}

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "got6-themes-"))
  dirs.push(dir)
  return dir
}

function memory(initial: CustomTheme[] = []) {
  let count = 0
  const writes: string[] = []
  const store = createMemoryCustomThemes({ persist: async (text) => void writes.push(text), initial, now: () => "2026-12-05T10:00:00.000Z", newId: () => `custom-${(count++).toString(16).padStart(8, "0")}` })
  return { store, writes }
}

describe("custom themes store", () => {
  test("adds, lists and persists a theme", async () => {
    const { store, writes } = memory()
    const done = await store.add({ name: "Mine", tokens: tokens() }, { draft: false })
    expect(done).toEqual({ ok: true, theme: { id: "custom-00000000", name: "Mine", tokens: tokens(), draft: false, createdAt: "2026-12-05T10:00:00.000Z" } })
    expect(store.list().map((theme) => theme.name)).toEqual(["Mine"])
    expect(writes.length).toBe(1)
  })

  test("stops at 20 themes", async () => {
    const { store } = memory()
    for (let at = 0; at < MAX_CUSTOM_THEMES; at += 1) expect((await store.add({ name: `T${at}`, tokens: tokens() }, { draft: false })).ok).toBe(true)
    expect(await store.add({ name: "One more", tokens: tokens() }, { draft: false })).toEqual({ ok: false, error: "full" })
    expect(await store.add({ name: "A draft", tokens: tokens() }, { draft: true })).toEqual({ ok: false, error: "full" })
    expect(store.list().length).toBe(MAX_CUSTOM_THEMES)
  })

  test("stops at 5 drafts, and keeping one frees a slot", async () => {
    const { store } = memory()
    for (let at = 0; at < MAX_DRAFTS; at += 1) expect((await store.add({ name: `D${at}`, tokens: tokens() }, { draft: true })).ok).toBe(true)
    expect(await store.add({ name: "D6", tokens: tokens() }, { draft: true })).toEqual({ ok: false, error: "drafts_full" })
    expect((await store.add({ name: "Own", tokens: tokens() }, { draft: false })).ok).toBe(true)
    expect((await store.keep("custom-00000000"))?.draft).toBe(false)
    expect((await store.add({ name: "D6", tokens: tokens() }, { draft: true })).ok).toBe(true)
  })

  test("renames, replaces tokens and keeps a draft when edited", async () => {
    const { store } = memory()
    await store.add({ name: "Old", tokens: tokens() }, { draft: true })
    const renamed = await store.update("custom-00000000", { name: "New" })
    expect(renamed?.name).toBe("New")
    expect(renamed?.draft).toBe(false)
    expect(await store.update("custom-0000ffff", { name: "x" })).toBeNull()
  })

  test("deletes one theme and reports a missing id", async () => {
    const { store } = memory()
    await store.add({ name: "A", tokens: tokens() }, { draft: false })
    await store.add({ name: "B", tokens: tokens() }, { draft: false })
    expect(await store.remove("custom-00000000")).toBe(true)
    expect(await store.remove("custom-00000000")).toBe(false)
    expect(store.list().map((theme) => theme.name)).toEqual(["B"])
  })

  test("a failed write changes nothing", async () => {
    const store = createMemoryCustomThemes({
      persist: async () => {
        throw new Error("disk full")
      },
      initial: [],
      now: () => "2026-12-05T10:00:00.000Z",
      newId: () => "custom-00000000",
    })
    await expect(store.add({ name: "A", tokens: tokens() }, { draft: false })).rejects.toThrow("disk full")
    expect(store.list()).toEqual([])
  })
})

describe("custom themes file", () => {
  test("saves as JSON in the data folder and loads again", async () => {
    const dir = await tempDir()
    const first = await openCustomThemes(dir)
    await first.add({ name: "Mine", tokens: tokens() }, { draft: false })
    const text = await readFile(path.join(dir, "themes.json"), "utf8")
    expect(JSON.parse(text).themes[0].name).toBe("Mine")
    const second = await openCustomThemes(dir)
    expect(second.list().map((theme) => theme.name)).toEqual(["Mine"])
  })

  test("a missing, broken or hand-edited file keeps only valid themes", async () => {
    const dir = await tempDir()
    expect((await openCustomThemes(dir)).list()).toEqual([])
    const good = { id: "custom-0a0a0a0a", name: "Good", tokens: tokens(), draft: false, createdAt: "2026-12-05T10:00:00.000Z" }
    const bad = { id: "custom-0b0b0b0b", name: "Bad", tokens: { ...tokens(), bg: "url(x)" }, draft: false, createdAt: "x" }
    const oddId = { ...good, id: "../etc" }
    await writeFile(path.join(dir, "themes.json"), JSON.stringify({ themes: [good, bad, oddId] }))
    expect((await openCustomThemes(dir)).list().map((theme) => theme.name)).toEqual(["Good"])
    await writeFile(path.join(dir, "themes.json"), "not json")
    expect((await openCustomThemes(dir)).list()).toEqual([])
  })
})
