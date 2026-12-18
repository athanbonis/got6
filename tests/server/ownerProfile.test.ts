import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { LEAD_SET_OWNER_PROFILE_TOOL, LEAD_TOOL_NAMES } from "../../src/server/engine/toolNames.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { LEAD_TOOL_TIERS } from "../../src/server/lead/leadStructural.js"
import { leadIntroText, leadMcpTools } from "../../src/server/lead/leadTools.js"
import { createOwnerProfileStore, parseOwnerState, setOwnerProfile, type OwnerProfileStore } from "../../src/server/settings/ownerProfileStore.js"
import { registerOwnerProfileRoutes } from "../../src/server/settings/ownerProfileRoutes.js"
import { OWNER_GREETING, showOwnerGreeting, type GreetingFacts } from "../../src/shared/ownerGreeting.js"
import { checkProfilePatch, clampProjects, EMPTY_OWNER_PROFILE, MAX_NAME, MAX_PROJECT_NAME, MAX_PROJECTS, MAX_TONE, ownerProfileLines, profileIsEmpty } from "../../src/shared/ownerProfile.js"

describe("profile check and clamp", () => {
  test("text is trimmed to one line and cut to its limit", () => {
    const done = checkProfilePatch({ name: `  ${"A".repeat(MAX_NAME + 10)}\n x `, tone: `${"t".repeat(MAX_TONE + 5)}` })
    expect(done.ok && done.patch.name?.length).toBeLessThanOrEqual(MAX_NAME)
    expect(done.ok && done.patch.tone?.length).toBe(MAX_TONE)
    expect(checkProfilePatch({ name: " Sam \n Lee " })).toEqual({ ok: true, patch: { name: "Sam Lee" } })
  })

  test("projects: a list or text, at most five names, each cut", () => {
    expect(clampProjects("a, b;c\n d,,")).toBe("a, b, c, d")
    expect(clampProjects("1,2,3,4,5,6,7").split(", ")).toHaveLength(MAX_PROJECTS)
    expect(clampProjects("x".repeat(MAX_PROJECT_NAME + 9))).toHaveLength(MAX_PROJECT_NAME)
    expect(checkProfilePatch({ projects: ["got6", "site"] })).toEqual({ ok: true, patch: { projects: "got6, site" } })
  })

  test("length and timezone are refused when wrong, never guessed; empty clears", () => {
    expect(checkProfilePatch({ length: "huge" }).ok).toBe(false)
    expect(checkProfilePatch({ timezone: "Mars/Base" }).ok).toBe(false)
    expect(checkProfilePatch({ timezone: "Europe/Athens", length: "short" })).toEqual({ ok: true, patch: { timezone: "Europe/Athens", length: "short" } })
    expect(checkProfilePatch({ length: "", timezone: "" })).toEqual({ ok: true, patch: { length: "", timezone: "" } })
    expect(checkProfilePatch({ name: 5 }).ok).toBe(false)
    expect(checkProfilePatch({}).ok).toBe(false)
    expect(checkProfilePatch([]).ok).toBe(false)
    expect(checkProfilePatch({ other: "x" }).ok).toBe(false)
  })
})

describe("profile lines for the lead", () => {
  test("empty gives nothing", () => {
    expect(profileIsEmpty(EMPTY_OWNER_PROFILE)).toBe(true)
    expect(ownerProfileLines(EMPTY_OWNER_PROFILE)).toBe("")
  })

  test("a full profile is three short sentences", () => {
    const line = ownerProfileLines({ name: "Sam", length: "short", tone: "plain", projects: "got6, site", timezone: "Europe/Athens" })
    expect(line).toBe("The owner: Sam, Europe/Athens. Replies: short, plain. Main projects: got6, site.")
  })

  test("only the parts that are set show", () => {
    expect(ownerProfileLines({ ...EMPTY_OWNER_PROFILE, name: "Sam" })).toBe("The owner: Sam.")
    expect(ownerProfileLines({ ...EMPTY_OWNER_PROFILE, tone: "dry" })).toBe("Replies: dry.")
    expect(ownerProfileLines({ ...EMPTY_OWNER_PROFILE, timezone: "UTC", projects: "a" })).toBe("The owner: UTC. Main projects: a.")
  })
})

function memoryStore(): { store: OwnerProfileStore; saved: () => string } {
  let text = ""
  return { store: createOwnerProfileStore(async (next) => void (text = next)), saved: () => text }
}

describe("profile store", () => {
  test("a partial update keeps the other fields and survives a reload", async () => {
    const { store, saved } = memoryStore()
    await store.update({ name: "Sam", tone: "plain" })
    await store.update({ name: "Sam L" })
    expect(store.read().profile).toEqual({ ...EMPTY_OWNER_PROFILE, name: "Sam L", tone: "plain" })
    expect(parseOwnerState(saved()).profile.name).toBe("Sam L")
  })

  test("a bad update changes nothing", async () => {
    const { store, saved } = memoryStore()
    await store.update({ name: "Sam" })
    const before = saved()
    expect((await store.update({ timezone: "nope" })).ok).toBe(false)
    expect(saved()).toBe(before)
  })

  test("the greeting mark is kept, and a broken file reads as empty", async () => {
    const { store, saved } = memoryStore()
    await store.markGreetingSeen()
    expect(parseOwnerState(saved()).greetingSeen).toBe(true)
    expect(parseOwnerState("{nope")).toEqual({ profile: EMPTY_OWNER_PROFILE, greetingSeen: false })
    expect(parseOwnerState(JSON.stringify({ profile: { length: "huge", name: "Sam" }, greetingSeen: "yes" }))).toEqual({ profile: EMPTY_OWNER_PROFILE, greetingSeen: false })
  })
})

describe("the lead's prompt", () => {
  test("carries the profile lines only when there are some, and names the tool in one line", () => {
    const plain = leadIntroText("Boss", "memo")
    expect(plain).toContain(LEAD_SET_OWNER_PROFILE_TOOL)
    expect(leadIntroText("Boss", "memo", undefined, "", { profile: "" })).toBe(plain)
    const line = "The owner: Sam. Replies: short."
    const withProfile = leadIntroText("Boss", "memo", undefined, "", { profile: line })
    expect(withProfile).toContain(line)
    expect(withProfile.replace(`${line}\n\n`, "")).toBe(plain)
  })
})

describe("set_owner_profile tool", () => {
  const snapshot: EngineSnapshot = { spaces: [{ id: "desk", label: "Lead desk" }], agents: [] }
  function list(store: OwnerProfileStore | null) {
    const desk = createMemoryLeadDesk()
    return leadMcpTools({
      active: () => "ok",
      snapshot: () => snapshot,
      messages: () => [],
      acknowledged: () => new Set(),
      waiting: () => new Map(),
      deskWorkspaceId: () => "desk",
      decisions: () => desk.data().decisions,
      addDecision: (decision) => desk.addDecision(decision),
      withdraw: (id, reason) => desk.close(id, { how: "withdrawn", at: "t", reason }),
      ...(store ? { setOwnerProfile: (input: unknown) => setOwnerProfile(store, input) } : {}),
    })
  }

  test("is a just-do lead tool, offered only where the profile is kept", () => {
    const { store } = memoryStore()
    expect(LEAD_TOOL_NAMES).toContain(LEAD_SET_OWNER_PROFILE_TOOL)
    expect(LEAD_TOOL_TIERS[LEAD_SET_OWNER_PROFILE_TOOL]).toBe("just_do")
    expect(list(store).map((tool) => tool.name)).toContain(LEAD_SET_OWNER_PROFILE_TOOL)
    expect(list(null).map((tool) => tool.name)).not.toContain(LEAD_SET_OWNER_PROFILE_TOOL)
  })

  test("saves the fields given, refuses a bad one", async () => {
    const { store } = memoryStore()
    const tool = list(store).find((one) => one.name === LEAD_SET_OWNER_PROFILE_TOOL)
    expect((await tool?.call({ name: "Sam", length: "short" }))?.isError).toBe(false)
    expect((await tool?.call({ projects: "got6, site" }))?.isError).toBe(false)
    expect(store.read().profile).toEqual({ ...EMPTY_OWNER_PROFILE, name: "Sam", length: "short", projects: "got6, site" })
    expect((await tool?.call({ timezone: "Mars/Base" }))?.isError).toBe(true)
    expect((await tool?.call({}))?.isError).toBe(true)
    expect(store.read().profile.name).toBe("Sam")
  })
})

describe("set_owner_profile in the Done feed", () => {
  test("one line names the changed fields, not their values; no change or a refusal adds none", async () => {
    const { store } = memoryStore()
    const done = createLeadDone({ append: async () => undefined })
    await store.update({ name: "Sam" })
    await setOwnerProfile(store, { name: "Sam", length: "short", projects: "got6, site" }, done.record)
    await setOwnerProfile(store, { name: "Sam" }, done.record)
    await setOwnerProfile(store, { timezone: "Mars/Base" }, done.record)
    expect(done.recent()).toHaveLength(1)
    expect(done.recent()[0]).toMatchObject({ tool: LEAD_SET_OWNER_PROFILE_TOOL, targets: [], summary: "Owner profile: reply length, projects", result: "changed" })
  })
})

describe("owner profile routes", () => {
  let app: FastifyInstance
  let held: ReturnType<typeof memoryStore>
  beforeEach(async () => {
    held = memoryStore()
    app = Fastify()
    registerOwnerProfileRoutes(app, held.store)
    await app.ready()
  })
  afterEach(async () => {
    await app.close()
  })
  const put = (payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: "PUT", url: "/api/owner-profile", payload: JSON.stringify(payload), headers: { "content-type": "application/json", ...headers } })

  test("views, edits, and says when it is empty", async () => {
    expect((await app.inject({ method: "GET", url: "/api/owner-profile" })).json()).toMatchObject({ empty: true, greetingSeen: false })
    const saved = await put({ name: "Sam", timezone: "Europe/Athens" })
    expect(saved.json()).toMatchObject({ empty: false, profile: { name: "Sam", timezone: "Europe/Athens" } })
    expect((await put({ length: "huge" })).statusCode).toBe(400)
  })

  test("marks the greeting seen; neither call is the lead's", async () => {
    expect((await app.inject({ method: "POST", url: "/api/owner-profile/greeting-seen", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
    expect((await put({ name: "Sam" }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect(held.store.read().profile.name).toBe("")
    expect((await app.inject({ method: "POST", url: "/api/owner-profile/greeting-seen" })).json()).toMatchObject({ greetingSeen: true })
  })
})

describe("the first-run greeting", () => {
  const fresh: GreetingFacts = { loaded: true, engineUp: true, leadMessages: 0, profileEmpty: true, seen: false }
  test("shows on a first run only", () => {
    expect(showOwnerGreeting(fresh)).toBe(true)
    expect(showOwnerGreeting({ ...fresh, loaded: false })).toBe(false)
    expect(showOwnerGreeting({ ...fresh, engineUp: false })).toBe(false)
    expect(showOwnerGreeting({ ...fresh, leadMessages: 1 })).toBe(false)
    expect(showOwnerGreeting({ ...fresh, profileEmpty: false })).toBe(false)
    expect(showOwnerGreeting({ ...fresh, seen: true })).toBe(false)
  })

  test("is short fixed text", () => {
    expect(OWNER_GREETING.join(" ").length).toBeLessThan(400)
  })
})
