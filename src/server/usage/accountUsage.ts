import { accountOwnerLabel, type AccountReading } from "../../shared/accounts.js"
import type { AccountUsage } from "../../shared/types.js"
import type { AccountsStore } from "./accountsStore.js"
import { createPlanUsagePoller, type PlanAccount, type PlanUsageDeps, type PlanUsagePoller, type PlanUsageSource } from "../engine/planUsage.js"

// Multiple accounts (beta): plan usage per added account, read with the existing read-only source pointed at the
// account's login folder (the kind's own env name). Off: nothing runs. An account added from an existing folder is read
// the same way: the source opens only its login file, read-only, for plan usage, and never writes, refreshes or deletes
// there. A login it cannot use (missing or expired) reads as signed out; nothing is written to fix it.

export interface KindFacts {
  kind: string
  label: string
  source: PlanUsageSource
  accountEnv: (folder: string) => Record<string, string>
}

// The same source, reading the login in another folder. The app's own environment is not changed.
export function sourceInFolder(source: PlanUsageSource, env: Record<string, string>): PlanUsageSource {
  return { ...source, read: (deps) => source.read({ ...deps, env: { ...deps.env, ...env } }) }
}

export function addedPlanAccounts(store: AccountsStore, kinds: readonly KindFacts[]): PlanAccount[] {
  if (!store.enabled()) return []
  return kinds.flatMap((facts) =>
    store.kind(facts.kind).accounts.flatMap((account) => {
      const folder = store.folderOf(facts.kind, account.id)
      return folder === null ? [] : [{ accountLabel: accountOwnerLabel(facts.label, account.label), kind: facts.kind, source: sourceInFolder(facts.source, facts.accountEnv(folder)) }]
    }),
  )
}

// Readings for the fallback picker, from the tracker's accounts by label. Unknown accounts are left out (usable).
export function readingsFrom(accounts: readonly AccountUsage[], kindLabel: string, list: readonly { id: string | null; label: string }[]): AccountReading[] {
  return list.flatMap((a) => {
    const found = accounts.find((u) => u.owner === accountOwnerLabel(kindLabel, a.id === null ? null : a.label))
    return found ? [{ id: a.id, windows: [found.fiveHour, found.sevenDay] }] : []
  })
}

export interface AccountUsageDeps {
  store: AccountsStore
  kinds: () => readonly KindFacts[]
  deps: PlanUsageDeps
  onUpdate: Parameters<typeof createPlanUsagePoller>[0]["onUpdate"]
}

// sync() starts a poller for the added accounts as they are now, replacing the last one when the list changed.
export function createAccountUsage(options: AccountUsageDeps): { sync(): void; stop(): void } {
  let key = ""
  let poller: PlanUsagePoller | null = null
  return {
    sync() {
      const accounts = addedPlanAccounts(options.store, options.kinds())
      const next = accounts.map((a) => `${a.kind}|${a.accountLabel}`).join("\n")
      if (next === key) return
      key = next
      poller?.stop()
      poller = accounts.length === 0 ? null : createPlanUsagePoller({ accounts, deps: options.deps, onUpdate: options.onUpdate })
      poller?.start()
    },
    stop() {
      poller?.stop()
      poller = null
      key = ""
    },
  }
}
