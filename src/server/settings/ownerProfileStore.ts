import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { applyPatch, changedFields, checkProfilePatch, EMPTY_OWNER_PROFILE, parseOwnerProfile, type OwnerProfile } from "../../shared/ownerProfile.js"
import type { NewDoneEntry } from "../../shared/leadDone.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { LEAD_SET_OWNER_PROFILE_TOOL } from "../engine/toolNames.js"

// The owner profile and whether the first-run greeting was seen: owner-profile.json in the data folder.
export interface OwnerState {
  profile: OwnerProfile
  greetingSeen: boolean
}

// changed: the names of the fields that differ from before.
export type ProfileChange = { ok: true; profile: OwnerProfile; changed: string[] } | { ok: false; error: string }

export interface OwnerProfileStore {
  read(): OwnerState
  // A partial update, checked and clamped here; fields not given stay.
  update(raw: unknown): Promise<ProfileChange>
  markGreetingSeen(): Promise<void>
}

const FILE = "owner-profile.json"

export function parseOwnerState(raw: string | null): OwnerState {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed)) return { profile: EMPTY_OWNER_PROFILE, greetingSeen: false }
    return { profile: parseOwnerProfile(parsed.profile), greetingSeen: parsed.greetingSeen === true }
  } catch {
    return { profile: EMPTY_OWNER_PROFILE, greetingSeen: false }
  }
}

export function createOwnerProfileStore(persist: (text: string) => Promise<void> = async () => undefined, initial: OwnerState = { profile: EMPTY_OWNER_PROFILE, greetingSeen: false }): OwnerProfileStore {
  let state = initial
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const job = queue.then(run)
    queue = job.catch(() => undefined)
    return job
  }
  const save = async (next: OwnerState): Promise<void> => {
    await persist(JSON.stringify(next))
    state = next
  }
  return {
    read: () => state,
    update: (raw) =>
      serial(async () => {
        const checked = checkProfilePatch(raw)
        if (!checked.ok) return checked
        const profile = applyPatch(state.profile, checked.patch)
        const changed = changedFields(state.profile, profile)
        await save({ ...state, profile })
        return { ok: true, profile, changed }
      }),
    markGreetingSeen: () => serial(async () => (state.greetingSeen ? undefined : save({ ...state, greetingSeen: true }))),
  }
}

export async function openOwnerProfileStore(dir: string): Promise<OwnerProfileStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createOwnerProfileStore((text) => writeAtomically(file, text), parseOwnerState(await readOptional(file)))
}

// set_owner_profile: the lead saves what the owner told it; a partial update.
// The Done feed gets the names of the changed fields, not their values; nothing changed, no line.
export async function setOwnerProfile(store: OwnerProfileStore, input: unknown, record?: (entry: NewDoneEntry) => Promise<void>): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const done = await store.update(input)
  if (!done.ok) return done
  if (done.changed.length > 0) await record?.({ tool: LEAD_SET_OWNER_PROFILE_TOOL, targets: [], summary: `Owner profile: ${done.changed.join(", ")}`, result: "changed" })
  return { ok: true, text: "Saved. It shows in your role text from the next session." }
}
