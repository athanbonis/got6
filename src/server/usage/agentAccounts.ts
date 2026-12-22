import path from "node:path"
import { resolveAccountId } from "../../shared/accounts.js"
import type { AccountsStore } from "./accountsStore.js"

// Which login an agent really runs on, for the Usage tab. Taken from the account the agent was started with (its pinned
// CLAUDE_CONFIG_DIR), not from the space setting, and compared with what its own pick, its space or the default would pick now.

export const USUAL_LOGIN = "Usual login"

export interface AgentAccountView {
  // The account's name from Settings; "Usual login" for the default login.
  label: string
  // Its login folder, shortened with ~ under the home folder.
  folder: string
  // This account is the one new starts use when nothing else picks.
  isDefault: boolean
  // The agent's actual account is not the one its space (or the default) is set to; expected is that one's name.
  differs: boolean
  expected: string | null
}

type Reads = Pick<AccountsStore, "kind" | "folderOf" | "hasStarted" | "startedAccount" | "spaceChoice"> & Partial<Pick<AccountsStore, "pickOf">>

export interface AgentAccountInput {
  kind: string
  agent: { paneId: string; name: string }
  space: { id: string; label: string }
  lead: boolean
}

// The text of a folder: under the home folder it starts with "~".
export function shortFolder(folder: string, homedir: string): string {
  const rel = path.relative(homedir, folder)
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return folder
  return `~/${rel.split(path.sep).join("/")}`
}

// null: the setting is off, or the agent has not run yet (nothing pinned), so there is no actual account to show.
export function agentAccount(input: AgentAccountInput, store: Reads, usualFolder: string, homedir: string): AgentAccountView | null {
  const { kind, agent } = input
  if (!store.hasStarted(agent, kind)) return null
  const k = store.kind(kind)
  const actual = store.startedAccount(agent, kind)
  const id = actual?.id ?? null
  const label = actual?.label ?? USUAL_LOGIN
  const folder = id === null ? usualFolder : (store.folderOf(kind, id) ?? usualFolder)
  // Its own pick from the model picker, else what its space is set to (the lead ignores the space), else the kind's default,
  // else the usual login.
  const live = (candidate: string): boolean => k.accounts.some((a) => a.id === candidate)
  const wanted = resolveAccountId({ agent: store.pickOf?.(agent, kind) ?? null, space: input.lead ? null : store.spaceChoice(input.space, kind), global: k.defaultId, lead: input.lead }, live)
  const differs = wanted !== id
  const expected = !differs ? null : wanted === null ? USUAL_LOGIN : (k.accounts.find((a) => a.id === wanted)?.label ?? null)
  return { label, folder: shortFolder(folder, homedir), isDefault: id === (k.defaultId !== null && live(k.defaultId) ? k.defaultId : null), differs, expected }
}
