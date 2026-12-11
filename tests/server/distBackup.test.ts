import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import { diskDistBackup } from "../../src/server/updates/distBackup.js"

test("a failed build gets the old dist back; a good one drops the copy", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "got6-dist-"))
  try {
    await mkdir(path.join(root, "dist", "web"), { recursive: true })
    await writeFile(path.join(root, "dist", "web", "index.html"), "old")
    const backup = diskDistBackup(root)
    await backup.save()
    await writeFile(path.join(root, "dist", "web", "index.html"), "half built")
    await backup.restore()
    expect(await readFile(path.join(root, "dist", "web", "index.html"), "utf8")).toBe("old")
    expect(existsSync(path.join(root, "dist-prev"))).toBe(false)
    await backup.save()
    await backup.drop()
    expect(existsSync(path.join(root, "dist-prev"))).toBe(false)
    expect(await readFile(path.join(root, "dist", "web", "index.html"), "utf8")).toBe("old")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("no build yet: nothing to keep", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "got6-dist-"))
  try {
    await expect(diskDistBackup(root).save()).resolves.toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
