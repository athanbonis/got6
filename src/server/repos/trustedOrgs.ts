import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkOwnerName, sameOwner } from "../../shared/repoSpec.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// GitHub orgs whose repos start trusted in a new space (repoTrustPolicy.ts). trusted-orgs.json in the data folder. Agent-neutral.

export const TRUSTED_ORGS_FILE = "trusted-orgs.json"
export const MAX_TRUSTED_ORGS = 200

export type AddResult = "done" | "already" | "bad" | "full"

export interface TrustedOrgs {
  list(): string[]
  has(org: string): boolean
  add(org: string): Promise<AddResult>
  // False when it was not in the list.
  remove(org: string): Promise<boolean>
  // Seeded once from the trusted spaces there were before the list existed.
  seeded(): boolean
  seed(orgs: readonly string[]): Promise<void>
}

type Stored = { orgs: string[]; seeded: boolean }

function addTo(list: readonly string[], org: string): string[] {
  return list.some((known) => sameOwner(known, org)) ? [...list] : [...list, org]
}

export function parseTrustedOrgs(raw: string | null): Stored {
  try {
    const value: unknown = JSON.parse(raw ?? "")
    if (!isRecord(value)) return { orgs: [], seeded: false }
    const names = Array.isArray(value.orgs) ? value.orgs : []
    let orgs: string[] = []
    for (const name of names) {
      const checked = checkOwnerName(name)
      if (checked !== null && orgs.length < MAX_TRUSTED_ORGS) orgs = addTo(orgs, checked)
    }
    return { orgs, seeded: value.seeded === true }
  } catch {
    return { orgs: [], seeded: false }
  }
}

export async function openTrustedOrgs(dir: string): Promise<TrustedOrgs> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, TRUSTED_ORGS_FILE)
  let state = parseTrustedOrgs(await readOptional(file))
  let queue: Promise<unknown> = Promise.resolve()

  // One write at a time; the list changes only once its write is done, so a failed write changes nothing.
  const write = <T>(change: (current: Stored) => { next: Stored | null; result: T }): Promise<T> => {
    const run = queue.then(async () => {
      const { next, result } = change(state)
      if (next !== null) {
        await writeAtomically(file, JSON.stringify(next))
        state = next
      }
      return result
    })
    queue = run.catch(() => undefined)
    return run
  }

  return {
    list: () => [...state.orgs],
    has: (org) => state.orgs.some((known) => sameOwner(known, org)),
    add(org) {
      const checked = checkOwnerName(org)
      if (checked === null) return Promise.resolve("bad")
      return write<AddResult>((current) => {
        if (current.orgs.some((known) => sameOwner(known, checked))) return { next: null, result: "already" }
        if (current.orgs.length >= MAX_TRUSTED_ORGS) return { next: null, result: "full" }
        return { next: { ...current, orgs: [...current.orgs, checked] }, result: "done" }
      })
    },
    remove(org) {
      return write((current) => {
        const kept = current.orgs.filter((known) => !sameOwner(known, org))
        return kept.length === current.orgs.length ? { next: null, result: false } : { next: { ...current, orgs: kept }, result: true }
      })
    },
    seeded: () => state.seeded,
    seed(orgs) {
      return write((current) => {
        if (current.seeded) return { next: null, result: undefined }
        let list = current.orgs
        for (const org of orgs) {
          const checked = checkOwnerName(org)
          if (checked !== null && list.length < MAX_TRUSTED_ORGS) list = addTo(list, checked)
        }
        return { next: { orgs: list, seeded: true }, result: undefined }
      })
    },
  }
}
