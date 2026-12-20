import { mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { tempDir } from "./tempDir.js"
import { BACKUP_FOLDER, BACKUPS_KEPT, checkDataFolder, isOlderThanSupported } from "../../src/server/core/data/dataVersion.js"
import { cleanStrays } from "../../src/server/core/data/strayFiles.js"

let dir: string
beforeEach(async () => {
  dir = await tempDir("got6-data-")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const put = (name: string, text: string) => writeFile(path.join(dir, name), text)
const read = (name: string) => readFile(path.join(dir, name), "utf8")
const json = async (name: string) => JSON.parse(await read(name)) as Record<string, unknown>

describe("checkDataFolder", () => {
  it("writes the version in an empty folder and makes no backup", async () => {
    expect((await checkDataFolder(dir)).status).toBe("fresh")
    expect((await json("data-version.json")).dataVersion).toBe(1)
    expect(await readdir(dir)).not.toContain(BACKUP_FOLDER)
  })

  it("upgrades an unversioned folder: backup first, versions added, nothing lost", async () => {
    await put("lead-desk.json", JSON.stringify({ workspaceId: "w", decisions: [], sets: [{ id: "s" }] }))
    await put("spaces.json", "[]")
    const result = await checkDataFolder(dir)
    expect(result.status).toBe("upgraded")
    const desk = await json("lead-desk.json")
    expect(desk).toMatchObject({ version: 1, workspaceId: "w", sets: [{ id: "s" }] })
    expect(await read("spaces.json")).toBe("[]")
    const data = await json("data-version.json")
    expect(data.dataVersion).toBe(1)
    expect((data.files as Record<string, number>)["spaces.json"]).toBe(1)
    const backups = await readdir(path.join(dir, BACKUP_FOLDER))
    expect(backups).toHaveLength(1)
    expect(JSON.parse(await readFile(path.join(dir, BACKUP_FOLDER, backups[0]!, "lead-desk.json"), "utf8"))).not.toHaveProperty("version")
  })

  it("does nothing the second time", async () => {
    await put("spaces.json", "[]")
    await checkDataFolder(dir)
    expect((await checkDataFolder(dir)).status).toBe("current")
    expect(await readdir(path.join(dir, BACKUP_FOLDER))).toHaveLength(1)
  })

  it("starts on data from a newer build and changes nothing", async () => {
    await put("data-version.json", JSON.stringify({ dataVersion: 9 }))
    await put("spaces.json", "[]")
    expect(await checkDataFolder(dir)).toMatchObject({ status: "newer", found: 9 })
    expect((await json("data-version.json")).dataVersion).toBe(9)
  })

  it("a failed step puts the files back, says so and does not start", async () => {
    const original = JSON.stringify({ workspaceId: "w", decisions: [] })
    await put("lead-desk.json", original)
    await put("spaces.json", "[1]")
    const result = await checkDataFolder(dir, {
      migrations: [
        {
          to: 1,
          run: async ({ dir: folder, touch }) => {
            touch("lead-desk.json")
            await writeFile(path.join(folder, "lead-desk.json"), "{}")
            throw new Error("disk full")
          },
        },
      ],
    })
    expect(result.status).toBe("failed")
    if (result.status !== "failed") return
    expect(result.message).toContain("disk full")
    expect(result.message).toContain("did not start")
    expect(await read("lead-desk.json")).toBe(original)
    expect(await read("spaces.json")).toBe("[1]")
    await expect(read("data-version.json")).rejects.toThrow()
  })

  it("refuses a broken data-version.json instead of starting blank", async () => {
    await put("data-version.json", "{nope")
    await put("spaces.json", "[1]")
    expect((await checkDataFolder(dir)).status).toBe("failed")
    expect(await read("spaces.json")).toBe("[1]")
  })

  it("keeps the last three backups", async () => {
    await put("spaces.json", "[]")
    let clock = Date.UTC(2026, 11, 1)
    for (let i = 0; i < BACKUPS_KEPT + 2; i++) {
      await rm(path.join(dir, "data-version.json"), { force: true })
      clock += 60_000
      expect((await checkDataFolder(dir, { now: () => clock })).status).toBe("upgraded")
    }
    const kept = (await readdir(path.join(dir, BACKUP_FOLDER))).sort()
    expect(kept).toHaveLength(BACKUPS_KEPT)
    expect(kept[0]).toContain("20261201-0003")
  })

  it("does not copy backups into backups or the voice models", async () => {
    await mkdir(path.join(dir, "voice-models"))
    await put("voice-models/big.bin", "x")
    await put("spaces.json", "[]")
    await checkDataFolder(dir)
    const backup = path.join(dir, BACKUP_FOLDER, (await readdir(path.join(dir, BACKUP_FOLDER)))[0]!)
    expect(await readdir(backup)).not.toContain("voice-models")
    expect(await readdir(backup)).not.toContain(BACKUP_FOLDER)
  })
})

describe("older than 0.12", () => {
  it("is told apart by shape and never changed", async () => {
    await put("people.json", "[]")
    await put("messages.jsonl", "")
    expect(isOlderThanSupported(await readdir(dir))).toBe(true)
    const result = await checkDataFolder(dir)
    expect(result.status).toBe("too-old")
    if (result.status !== "too-old") return
    expect(result.message).toContain("older than Got6 0.12")
    expect(result.message).toContain("Nothing was changed")
    expect((await readdir(dir)).sort()).toEqual(["messages.jsonl", "people.json"])
  })

  it("is not claimed for a folder that also has the lead desk", () => {
    expect(isOlderThanSupported(["people.json", "lead-desk.json"])).toBe(false)
    expect(isOlderThanSupported(["spaces.json"])).toBe(false)
  })
})

describe("cleanStrays", () => {
  it("removes old tmp and before-list copies only, in the data folder only", async () => {
    const now = Date.now()
    const old = new Date(now - 30 * 24 * 60 * 60_000)
    for (const name of ["a.json.123.tmp", "providers.json.before-list-abc", "fresh.json.tmp", "providers.json", "providers.json.broken-abc", "notes.txt"]) await put(name, "x")
    for (const name of ["a.json.123.tmp", "providers.json.before-list-abc", "providers.json", "providers.json.broken-abc", "notes.txt"]) await utimes(path.join(dir, name), old, old)
    await mkdir(path.join(dir, "other"))
    await writeFile(path.join(dir, "other", "x.tmp"), "x")
    await utimes(path.join(dir, "other", "x.tmp"), old, old)
    expect((await cleanStrays(dir, now)).sort()).toEqual(["a.json.123.tmp", "providers.json.before-list-abc"])
    expect((await readdir(dir)).sort()).toEqual(["fresh.json.tmp", "notes.txt", "other", "providers.json", "providers.json.broken-abc"])
    expect(await readdir(path.join(dir, "other"))).toEqual(["x.tmp"])
  })
})
