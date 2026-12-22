import { expect, test } from "vitest"
import { pickToSave } from "../../src/shared/accounts.js"
import { accountChoiceView } from "../../src/server/usage/accountChoice.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { removeTempDir, tempDir } from "./tempDir.js"

// The account row's view and the pick it saves: an agent follows its space, the lead follows the default, each until it picks its own.

const AGENT = { paneId: "w1:p1", name: "alpha" }
const LEAD = { paneId: "w0:p1", name: "lead" }
const SPACE = { id: "w1", label: "web" }

async function withStore(run: (store: ReturnType<typeof openAccountsStore>, ids: { studio: string; side: string }) => Promise<void>): Promise<void> {
  const dir = await tempDir("got6-account-choice-")
  const store = openAccountsStore({ dir, enabled: () => true })
  try {
    const studio = (await store.add("claude", "studio"))!.id
    const side = (await store.add("claude", "side"))!.id
    await run(store, { studio, side })
  } finally {
    await removeTempDir(dir, [store.settled()])
  }
}

test("no added account: no row", async () => {
  const dir = await tempDir("got6-account-choice-")
  const store = openAccountsStore({ dir, enabled: () => true })
  expect(accountChoiceView({ kind: "claude", agent: AGENT, space: SPACE, lead: false }, store)).toBeNull()
  await removeTempDir(dir, [store.settled()])
})

test("an agent inherits its space's account; the lead inherits the default and has no space", async () => {
  await withStore(async (store, { studio, side }) => {
    await store.setDefault("claude", side)
    await store.setSpace(SPACE, "claude", studio)
    const agent = accountChoiceView({ kind: "claude", agent: AGENT, space: SPACE, lead: false }, store)
    expect(agent).toMatchObject({ defaultId: side, current: studio, inherited: studio, space: { name: "web", accountId: studio } })
    expect(agent?.list.map((one) => one.label)).toEqual(["Usual login", "studio", "side"])
    const lead = accountChoiceView({ kind: "claude", agent: LEAD, space: SPACE, lead: true }, store)
    expect(lead).toMatchObject({ defaultId: side, current: side, inherited: side })
    expect(lead?.space).toBeUndefined()
  })
})

test("the lead's own pick wins over the default, for its next new sessions", async () => {
  await withStore(async (store, { studio, side }) => {
    await store.setDefault("claude", side)
    expect(await store.setPick(LEAD, "claude", studio)).toBe(true)
    expect(store.folderFor({ kind: "claude", agent: LEAD, space: SPACE, lead: true, fresh: true }).folder).toBe(store.folderOf("claude", studio))
    // Kept across starts, unlike a choice made before the first run.
    expect(store.folderFor({ kind: "claude", agent: LEAD, space: SPACE, lead: true, fresh: true }).folder).toBe(store.folderOf("claude", studio))
    expect(accountChoiceView({ kind: "claude", agent: LEAD, space: SPACE, lead: true }, store)).toMatchObject({ current: studio, inherited: side })
    // Cleared: it follows the default again.
    await store.setPick(LEAD, "claude", null)
    expect(store.folderFor({ kind: "claude", agent: LEAD, space: SPACE, lead: true, fresh: true }).folder).toBe(store.folderOf("claude", side))
  })
})

test("a pick of the usual login holds even when the space and the default name an account", async () => {
  await withStore(async (store, { studio, side }) => {
    await store.setDefault("claude", side)
    await store.setSpace(SPACE, "claude", studio)
    await store.setPick(AGENT, "claude", "usual")
    expect(store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true }).folder).toBeNull()
    expect(store.folderPreview({ kind: "claude", agent: AGENT, space: SPACE })).toBeNull()
    // A resume stays on the account it started on.
    expect(store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: false }).folder).toBeNull()
    expect(store.users("claude", studio)).toEqual([])
  })
})

test("a pick that is not a live account is refused; a removed account's pick falls back to the space", async () => {
  await withStore(async (store, { studio, side }) => {
    expect(await store.setPick(AGENT, "claude", "nope000000")).toBe(false)
    await store.setSpace(SPACE, "claude", studio)
    await store.setPick(AGENT, "claude", side)
    await store.remove("claude", side)
    expect(store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true }).folder).toBe(store.folderOf("claude", studio))
  })
})

test("the pick survives a reload of the file", async () => {
  const dir = await tempDir("got6-account-choice-")
  const first = openAccountsStore({ dir, enabled: () => true })
  const studio = (await first.add("claude", "studio"))!.id
  await first.setPick(AGENT, "claude", studio)
  await first.settled()
  const again = openAccountsStore({ dir, enabled: () => true })
  expect(again.pickOf(AGENT, "claude")).toBe(studio)
  await removeTempDir(dir, [first.settled(), again.settled()])
})

test("the pick saved is none when the chosen account is the one it would get anyway", () => {
  expect(pickToSave({ inherited: "usual" }, "usual")).toBeNull()
  expect(pickToSave({ inherited: "usual" }, "abc123")).toBe("abc123")
})
