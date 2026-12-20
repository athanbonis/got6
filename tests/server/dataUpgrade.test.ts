import { execFileSync } from "node:child_process"
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tempDir } from "./tempDir.js"
import { BACKUP_FOLDER, checkDataFolder } from "../../src/server/core/data/dataVersion.js"
import { openProviderSecrets } from "../../src/server/settings/providerSecrets.js"
import { openSettingsStore } from "../../src/server/settings/settingsStore.js"
import { openLeadDesk } from "../../src/server/lead/leadDesk.js"
import { openPhoneStore } from "../../src/server/phone/deviceStore.js"
import { openStore } from "../../src/server/messages/store.js"
import { openEngineSessions, openEngineSpaces } from "../../src/server/engine/engineSessions.js"
import { openSpaceGroups } from "../../src/server/spaces/spaceGroups.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { diskSpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { openFolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { openWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "data-folders")
const RELEASES = ["0.12", "0.13", "0.14", "0.15"]
const repoSpace = { id: "ws-repo", label: "Repo space" }
const plainSpace = { id: "ws-plain", label: "Plain space" }

let root: string
let data: string

async function filesUnder(folder: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name)
    if (entry.isDirectory()) out.push(...(await filesUnder(file)))
    else out.push(file)
  }
  return out
}

// A copy of the saved folder with the two placeholder roots filled in; a real repo for the repo space, a plain folder for the other.
async function setUp(release: string): Promise<void> {
  await cp(path.join(FIXTURES, release), data, { recursive: true })
  for (const file of await filesUnder(data)) {
    const text = await readFile(file, "utf8")
    if (text.includes("/__fixture__") || text.includes("/__data__")) await writeFile(file, text.replaceAll("/__fixture__", root.replaceAll("\\", "/")).replaceAll("/__data__", data.replaceAll("\\", "/")))
  }
  await mkdir(path.join(root, "managed", "spaces", "plain-space"), { recursive: true })
  await mkdir(path.join(root, "repo"), { recursive: true })
  try {
    execFileSync("git", ["init", "-q"], { cwd: path.join(root, "repo") })
  } catch {
    // Git is optional: the readers do not run it.
  }
}

beforeEach(async () => {
  root = await tempDir("got6-up-")
  data = path.join(root, "data")
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe.each(RELEASES)("upgrade from %s", (release) => {
  it("keeps every space, agent, worktree record, decision, setting and key", async () => {
    await setUp(release)
    const before = await readFile(path.join(data, "spaces.json"), "utf8")
    const check = await checkDataFolder(data)
    expect(check.status).toBe("upgraded")
    // data-version.json written, a copy of the old folder kept, the old spaces file untouched.
    expect(JSON.parse(await readFile(path.join(data, "data-version.json"), "utf8")).dataVersion).toBe(1)
    const backups = await readdir(path.join(data, BACKUP_FOLDER))
    expect(backups).toHaveLength(1)
    expect(await readFile(path.join(data, BACKUP_FOLDER, backups[0]!, "spaces.json"), "utf8")).toBe(before)
    expect(JSON.parse(await readFile(path.join(data, "lead-desk.json"), "utf8")).version).toBe(1)

    // Spaces: one with a repo, one plain folder with no repos (git optional).
    const homes = await openSpaceHomes(data)
    expect(homes.get(repoSpace)).toBe(path.join(root, "repo").replaceAll("\\", "/"))
    expect(homes.get(plainSpace)).toBe(path.join(root, "managed", "spaces", "plain-space").replaceAll("\\", "/"))
    expect(homes.extraRepos(plainSpace)).toEqual([])
    expect(homes.about(repoSpace).topic).toBe("Fixture topic")
    expect(homes.allowRules(repoSpace)).toEqual(["Bash(git status)"])
    expect(homes.setupCommand(repoSpace)).toBe("pnpm install")
    expect((await openSpaceGroups(data)).view([repoSpace, plainSpace]).some((group) => group.name === "Fixture group")).toBe(true)
    expect((await openEngineSpaces(data)).list().map((space) => space.id).sort()).toEqual(["ws-plain", "ws-repo"])

    // Agents, and the worktree record of the repo space's agent.
    const sessions = (await openEngineSessions(data)).list()
    expect(sessions.map((session) => [session.name, session.workspaceId, session.sessionId]).sort()).toEqual([
      ["alpha", "ws-repo", "sess-alpha"],
      ["beta", "ws-plain", "sess-beta"],
    ])
    expect((await openWorktreeRecords(data)).find({ paneId: "pane-1", name: "alpha" })).toMatchObject({ branch: "worktree-alpha", base: "main" })
    expect((await openFolderAgents(data)).find({ paneId: "pane-2", name: "beta" })).toMatchObject({ workspaceId: "ws-plain", worktrees: [] })

    // Decisions: the log lines of both spaces and the lead's card.
    const decisions = diskSpaceDecisions(data, path.join(root, "managed"))
    expect(await decisions.readAll(decisions.fileFor(repoSpace.id, null))).toContain("Repo space decision?")
    expect(await decisions.readAll(decisions.fileFor(plainSpace.id, null))).toContain("Plain space decision?")
    const desk = (await openLeadDesk(data)).data()
    expect(desk).toMatchObject({ workspaceId: "ws-repo", personId: "person-1", paneId: "pane-lead" })
    expect(desk.decisions.map((card) => card.title)).toContain("Fixture card?")

    // Settings, the phone device token and (0.13 on) the saved key.
    const settings = await openSettingsStore(data)
    expect(settings.get("voiceOn")).toBe(true)
    expect(settings.get("spendingOn")).toBe(true)
    // A paired phone expires after hours idle, so the check runs at the time the fixture was made, not today.
    const phone = JSON.parse(await readFile(path.join(data, "phone-access.json"), "utf8")) as { devices: { lastSeen: number }[] }
    vi.useFakeTimers({ toFake: ["Date"], now: phone.devices[0].lastSeen + 60_000 })
    try {
      expect((await openPhoneStore(data)).devices().map((device) => device.name)).toEqual(["Fixture phone"])
    } finally {
      vi.useRealTimers()
    }
    if (release !== "0.12") expect(openProviderSecrets(data).get("openrouter")).toEqual({ key: "sk-fixture-0000000000", bound: "bound-fixture" })

    // The chat.
    expect((await openStore(data)).all().map((message) => ("text" in message ? message.text : ""))).toEqual(["hello fixture", "reply fixture"])
  })

  it("keeps all of it after the stores write again, and a second start changes nothing", async () => {
    await setUp(release)
    await checkDataFolder(data)
    const settings = await openSettingsStore(data)
    await settings.set("voiceOn", false)
    const desk = await openLeadDesk(data)
    await desk.setPaused(true)
    const homes = await openSpaceHomes(data)
    await homes.setEmoji(plainSpace, "🌱")
    const written = JSON.parse(await readFile(path.join(data, "lead-desk.json"), "utf8"))
    expect(written.version).toBe(1)
    expect(written.paused).toBe(true)
    expect(written.workspaceId).toBe("ws-repo")
    expect((await openSpaceHomes(data)).get(repoSpace)).not.toBeNull()
    expect((await checkDataFolder(data)).status).toBe("current")
    expect(await readdir(path.join(data, BACKUP_FOLDER))).toHaveLength(1)
  })

  it("lead-desk.json keeps a newer build's field, gets its own sets list, and gains no field it never had", async () => {
    await setUp(release)
    const file = path.join(data, "lead-desk.json")
    const later = [{ id: "l1", note: "from a newer build" }]
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")), later }))
    await checkDataFolder(data)
    await (await openLeadDesk(data)).setPaused(true)
    const after = JSON.parse(await readFile(file, "utf8"))
    expect(after.later).toEqual(later)
    expect(after.sets).toEqual([])
    expect(after.paused).toBe(true)

    await rm(data, { recursive: true, force: true })
    await setUp(release)
    await checkDataFolder(data)
    await (await openLeadDesk(data)).setPaused(true)
    expect("later" in JSON.parse(await readFile(file, "utf8"))).toBe(false)
  })

})

it("leaves the saved fixture folders themselves untouched", async () => {
  for (const release of RELEASES) expect((await stat(path.join(FIXTURES, release, "spaces.json"))).isFile()).toBe(true)
})
