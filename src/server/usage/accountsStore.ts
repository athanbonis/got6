import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { mkdir, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { switchTarget } from "../../shared/accountSwitch.js"
import { checkAccountLabel, fallbackNote, fullWindow, isAccountId, MAX_ACCOUNTS_PER_KIND, pickAccount, resolveAccountId, USUAL_LOGIN, type Account, type AccountReading } from "../../shared/accounts.js"
import { isRecord } from "../../shared/guards.js"
import { writeAtomically } from "../core/folders.js"
import { checkAccountFolder, type FolderRefusal } from "./accountFolder.js"

// Multiple accounts (beta). accounts.json in the data folder; a login folder per account under accounts/<kind>/<id>.
// Got6 only makes and deletes these folders. The agent writes its own login there; Got6 reads only that login file,
// read-only, for plan usage (accountUsage.ts). An account added from an existing folder (account.folder) points at the
// owner's own folder instead: this store only checks it is a folder and never deletes it; removing it only forgets it.
// Plan usage reads its login file the same read-only way and never writes there.
// While the setting is off nothing here reads or writes the file or the folders.

export interface KindAccounts {
  accounts: Account[]
  // Removed accounts whose login folder is kept, so their agents can still resume.
  kept: Account[]
  // New starts move to the next account when one is full. On by default once a kind has 2+ accounts.
  fallback: boolean
  // The account new starts use when neither the agent nor its space picks one; null is the usual login.
  defaultId: string | null
}

export interface AccountsStore {
  enabled(): boolean
  kind(kind: string): KindAccounts
  add(kind: string, label: string): Promise<Account | null>
  // An existing login folder by absolute path; it must be a folder already.
  addFolder(kind: string, label: string, folder: unknown): Promise<Account | { error: "bad_label" | "no_folder" | FolderRefusal }>
  // Keeps the login folder.
  remove(kind: string, id: string): Promise<boolean>
  // Deletes the login folder of a removed account (an added existing folder is only forgotten). False when it is not a removed account.
  deleteLoginData(kind: string, id: string): Promise<boolean>
  setFallback(kind: string, on: boolean): Promise<void>
  // The kind's default for new starts; null goes back to the usual login. False when the id is not a live account.
  setDefault(kind: string, id: string | null): Promise<boolean>
  // The login folder, or null for the default account and for an id the kind does not have.
  folderOf(kind: string, id: string | null): string | null
  // The agent's own choice; null follows the space.
  setAgent(agent: AgentKey, kind: string, id: string | null): Promise<void>
  agentChoice(agent: AgentKey, kind: string): string | null
  // The agent's own account from the model picker (an account id, or USUAL_LOGIN), kept across new sessions; null follows
  // its space (the lead: the default). Unlike setAgent, also after the first run: the next new session starts there.
  // False when the setting is off or the id is not a live account of the kind.
  setPick(agent: AgentKey, kind: string, id: string | null): Promise<boolean>
  pickOf(agent: AgentKey, kind: string): string | null
  // True once the agent has run: its account is fixed.
  hasStarted(agent: AgentKey, kind: string): boolean
  setSpace(space: SpaceKey, kind: string, id: string | null): Promise<void>
  spaceChoice(space: SpaceKey, kind: string): string | null
  // Keeps the space's accounts across a rename; space.label is the old label.
  relabelSpace(space: SpaceKey, label: string): Promise<void>
  // Keeps the agent's account choice and pin across a rename (they are found by pane and name); oldName is the former name.
  // Also while the setting is off, so a pin is there when it is turned on again; nothing is written when there is none.
  renameAgent(agent: AgentKey, oldName: string): Promise<void>
  // The login folder a run of this agent starts with: null for the default account or when the setting is off.
  // A new session decides the account (agent, space, default, then fallback when the chosen one is full) and pins it;
  // a resume uses the account the agent started on. note: the quiet line to write once, when fallback moved the start.
  // refuse: the run must not start (a kind that cannot start on an existing session, resumed on an account it cannot use):
  // "gone" when the account's login data was deleted, "off" when the setting is off. Never a quiet move to another login.
  folderFor(run: { kind: string; agent: AgentKey; space: SpaceKey; lead: boolean; fresh: boolean }): { folder: string | null; note?: string; refuse?: "gone" | "off" }
  // The account the agent started on, when it is not the default; removed accounts count.
  startedAccount(agent: AgentKey, kind: string): Account | null
  // The login folder a new session of this agent would start with, with no fallback and nothing pinned (a start on an
  // existing session never moves accounts); null for the default account or when the setting is off.
  folderPreview(run: { kind: string; agent: AgentKey; space: SpaceKey }): string | null
  // Names of the agents that use or chose this account.
  users(kind: string, id: string): string[]
  // Where an agent stopped at its limit can go: another account of the kind with room, when the setting and the kind's fallback are on
  // and the agent's own account reads as full. null: it waits. Decided on the readings of now; the lead counts too.
  switchPlan(agent: AgentKey, kind: string): { id: string | null; label: string; from: string; until: number } | null
  // The agent's next new session starts on this account (null: the usual login), once; folderFor takes it. Held in memory only.
  moveTo(agent: AgentKey, kind: string, id: string | null): void
  // Forgets a move that was not taken.
  clearMove(agent: AgentKey): void
}

export interface AgentKey {
  paneId: string
  name: string
}
export interface SpaceKey {
  id: string
  label: string
}

interface Data {
  kinds: Record<string, KindAccounts>
  // started: the account the agent first ran on (null id: the default), kept for resume. Without it, only a choice before the first run.
  // pick: the agent's own choice from the model picker (an id or USUAL_LOGIN), kept when the pin changes.
  agents: { paneId: string; name: string; kind: string; id: string | null; started?: true; pick?: string }[]
  spaces: { id: string; label: string; kind: string; accountId: string }[]
}

const FILE = "accounts.json"
const MAX_BYTES = 256 * 1024
const MAX_AGENTS = 500

// Keeps the newest MAX_AGENTS pins. A kind that follows its session loses its started pins on the usual login first (no pin means the usual login), so an agent on an account keeps its pin.
function trimAgents(agents: Data["agents"], follows: (kind: string) => boolean): Data["agents"] {
  let extra = agents.length - MAX_AGENTS
  if (extra <= 0) return agents
  const out = agents.filter((a) => {
    if (extra > 0 && a.id === null && a.started === true && a.pick === undefined && follows(a.kind)) {
      extra--
      return false
    }
    return true
  })
  return out.slice(-MAX_AGENTS)
}

// An account's folder field: absent (Got6's own folder) or an absolute path. Anything else drops the account.
const okFolder = (value: unknown): boolean => value === undefined || (typeof value === "string" && value.length <= 1024 && (path.win32.isAbsolute(value) || path.posix.isAbsolute(value)))

function parseAccounts(value: unknown): Account[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((a): a is Account => isRecord(a) && isAccountId(a.id) && typeof a.label === "string" && a.label.length > 0 && a.label.length <= 80 && okFolder(a.folder))
    .slice(0, 32)
    .map((a) => (a.folder === undefined ? { id: a.id, label: a.label } : { id: a.id, label: a.label, folder: a.folder }))
}

export function parseAccountsFile(raw: string | null): Data {
  const empty: Data = { kinds: {}, agents: [], spaces: [] }
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed)) return empty
    const kinds: Data["kinds"] = {}
    if (isRecord(parsed.kinds)) {
      for (const [name, value] of Object.entries(parsed.kinds)) {
        if (!isRecord(value)) continue
        const accounts = parseAccounts(value.accounts)
        const defaultId = isAccountId(value.defaultId) && accounts.some((a) => a.id === value.defaultId) ? value.defaultId : null
        kinds[name] = { accounts, kept: parseAccounts(value.kept), fallback: value.fallback !== false, defaultId }
      }
    }
    const agents = Array.isArray(parsed.agents)
      ? parsed.agents.filter((a): a is Data["agents"][number] => isRecord(a) && typeof a.paneId === "string" && typeof a.name === "string" && typeof a.kind === "string" && (a.id === null || isAccountId(a.id)) && (a.started === undefined || a.started === true) && (a.pick === undefined || a.pick === USUAL_LOGIN || isAccountId(a.pick))).slice(-MAX_AGENTS)
      : []
    const spaces = Array.isArray(parsed.spaces)
      ? parsed.spaces.filter((s): s is Data["spaces"][number] => isRecord(s) && typeof s.id === "string" && typeof s.label === "string" && typeof s.kind === "string" && (s.accountId === USUAL_LOGIN || isAccountId(s.accountId)))
      : []
    return { kinds, agents, spaces }
  } catch {
    return empty
  }
}

export interface AccountsDeps {
  dir: string
  enabled: () => boolean
  newId?: () => string
  // The plan windows of the kind's accounts (id null is the default), for fallback; unknown readings may be left out.
  readings?: (kind: string, accounts: readonly { id: string | null; label: string }[]) => AccountReading[]
  now?: () => number
  // The kind's default login folder (its main account), refused as an added folder; null when not known.
  defaultFolder?: (kind: string) => string | null
  // True when the path is a folder (follows links); never reads inside it.
  isFolder?: (folder: string) => Promise<boolean>
  platform?: NodeJS.Platform
  homedir?: string
  // True for a kind that cannot start on an existing session (its resumes belong to an agent that already ran, and a wrong
  // login would lose the chat): its resumes stay on the account the agent started on, and its pins outlive deleted login data.
  followsSession?: (kind: string) => boolean
}

const realIsFolder = async (folder: string): Promise<boolean> => {
  try {
    return (await stat(folder)).isDirectory()
  } catch {
    return false
  }
}

// settled: resolves once every queued write is done (for a clean stop and for tests).
export function openAccountsStore(deps: AccountsDeps): AccountsStore & { settled(): Promise<void> } {
  let data: Data | null = null
  let queue: Promise<unknown> = Promise.resolve()
  // Account moves waiting for the agent's next new session (switchPlan), by pane, name and kind.
  const moves = new Map<string, string | null>()
  const file = path.join(deps.dir, FILE)
  const load = (): Data => {
    if (data !== null) return data
    let raw: string | null = null
    try {
      raw = readFileSync(file, "utf8")
      if (raw.length > MAX_BYTES) raw = null
    } catch {
      raw = null
    }
    data = parseAccountsFile(raw)
    return data
  }
  const save = (next: Data): Promise<void> => {
    data = next
    const done = queue.then(async () => {
      await mkdir(deps.dir, { recursive: true })
      await writeAtomically(file, JSON.stringify(next))
    })
    queue = done.catch(() => undefined)
    return done
  }
  const emptyKind = (): KindAccounts => ({ accounts: [], kept: [], fallback: true, defaultId: null })
  const kindOf = (d: Data, kind: string): KindAccounts => d.kinds[kind] ?? emptyKind()
  const withKind = (d: Data, kind: string, next: KindAccounts): Data => ({ ...d, kinds: { ...d.kinds, [kind]: next } })
  const ownFolder = (kind: string, id: string): string => path.join(deps.dir, "accounts", kind, id)
  const find = (kind: string, id: string): Account | undefined => {
    const k = kindOf(load(), kind)
    return k.accounts.find((a) => a.id === id) ?? k.kept.find((a) => a.id === id)
  }
  const folder = (kind: string, id: string): string => find(kind, id)?.folder ?? ownFolder(kind, id)
  const isFollowing = (kind: string): boolean => deps.followsSession?.(kind) === true
  const known = (kind: string, id: string): boolean => {
    const k = kindOf(load(), kind)
    return k.accounts.some((a) => a.id === id) || k.kept.some((a) => a.id === id)
  }
  const newId = deps.newId ?? ((): string => randomBytes(6).toString("hex"))
  // The agent's own pick carried over to a record that replaces its old one.
  const keepPick = (old: Data["agents"][number] | undefined): { pick?: string } => (old?.pick === undefined ? {} : { pick: old.pick })
  // The agent's choice for a new session: its pick, else a choice made before its first run.
  const choiceOf = (pinned: Data["agents"][number] | undefined): string | null => pinned?.pick ?? (pinned?.started === true ? null : (pinned?.id ?? null))
  const noKind = (kind: string): boolean => !/^[a-z][a-z0-9-]{0,30}$/.test(kind)

  return {
    settled: () => queue.then(() => undefined),
    enabled: deps.enabled,
    kind: (kind) => (deps.enabled() ? kindOf(load(), kind) : emptyKind()),
    async add(kind, label) {
      if (!deps.enabled() || noKind(kind)) return null
      const d = load()
      const k = kindOf(d, kind)
      const clean = checkAccountLabel(label, k.accounts.map((a) => a.label))
      if (clean === null || k.accounts.length >= MAX_ACCOUNTS_PER_KIND) return null
      const account = { id: newId(), label: clean }
      if (!isAccountId(account.id)) return null
      // Private to the owner (a login folder holds the account's login): never wider than 0700.
      await mkdir(ownFolder(kind, account.id), { recursive: true, mode: 0o700 })
      await save(withKind(load(), kind, { ...kindOf(load(), kind), accounts: [...kindOf(load(), kind).accounts, account] }))
      return account
    },
    async addFolder(kind, label, raw) {
      if (!deps.enabled() || noKind(kind)) return { error: "bad_label" }
      const k = kindOf(load(), kind)
      const clean = checkAccountLabel(label, k.accounts.map((a) => a.label))
      if (clean === null || k.accounts.length >= MAX_ACCOUNTS_PER_KIND) return { error: "bad_label" }
      const taken = [...k.accounts, ...k.kept].map((a) => folder(kind, a.id))
      const checked = checkAccountFolder(raw, { platform: deps.platform ?? process.platform, homedir: deps.homedir ?? os.homedir(), defaultFolder: deps.defaultFolder?.(kind) ?? null, dataDir: deps.dir, taken })
      if ("error" in checked) return checked
      if (!(await (deps.isFolder ?? realIsFolder)(checked.folder))) return { error: "no_folder" }
      const account: Account = { id: newId(), label: clean, folder: checked.folder }
      if (!isAccountId(account.id)) return { error: "bad_label" }
      await save(withKind(load(), kind, { ...kindOf(load(), kind), accounts: [...kindOf(load(), kind).accounts, account] }))
      return account
    },
    async remove(kind, id) {
      if (!deps.enabled()) return false
      const k = kindOf(load(), kind)
      const found = k.accounts.find((a) => a.id === id)
      if (!found) return false
      // A removed default goes back to the usual login.
      await save(withKind(load(), kind, { ...k, accounts: k.accounts.filter((a) => a.id !== id), kept: [...k.kept, found], defaultId: k.defaultId === id ? null : k.defaultId }))
      return true
    },
    async deleteLoginData(kind, id) {
      if (!deps.enabled()) return false
      const k = kindOf(load(), kind)
      if (!isAccountId(id) || !k.kept.some((a) => a.id === id)) return false
      // An added existing folder is the owner's: only forgotten, never deleted.
      if (k.kept.find((a) => a.id === id)?.folder === undefined) await rm(ownFolder(kind, id), { recursive: true, force: true })
      const d = load()
      // A kind whose resumes follow their account keeps its agents' pins: a resume then finds the account gone and is refused.
      const keepPins = isFollowing(kind)
      await save({ ...withKind(d, kind, { ...k, kept: k.kept.filter((a) => a.id !== id) }), agents: keepPins ? d.agents : d.agents.filter((a) => !(a.kind === kind && a.id === id)), spaces: d.spaces.filter((s) => !(s.kind === kind && s.accountId === id)) })
      return true
    },
    async setFallback(kind, on) {
      if (!deps.enabled() || noKind(kind)) return
      await save(withKind(load(), kind, { ...kindOf(load(), kind), fallback: on }))
    },
    async setDefault(kind, id) {
      if (!deps.enabled() || noKind(kind)) return false
      const k = kindOf(load(), kind)
      if (id !== null && !k.accounts.some((a) => a.id === id)) return false
      await save(withKind(load(), kind, { ...k, defaultId: id }))
      return true
    },
    folderOf: (kind, id) => (deps.enabled() && id !== null && isAccountId(id) && known(kind, id) ? folder(kind, id) : null),
    async setAgent(agent, kind, id) {
      if (!deps.enabled() || (id !== null && !kindOf(load(), kind).accounts.some((a) => a.id === id))) return
      const d = load()
      if (d.agents.some((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind && a.started === true)) return
      const old = d.agents.find((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind)
      const rest = d.agents.filter((a) => a !== old)
      await save({ ...d, agents: id === null && old?.pick === undefined ? rest : trimAgents([...rest, { ...agent, kind, id, ...keepPick(old) }], isFollowing) })
    },
    async setPick(agent, kind, id) {
      if (!deps.enabled() || noKind(kind)) return false
      if (id !== null && id !== USUAL_LOGIN && !kindOf(load(), kind).accounts.some((a) => a.id === id)) return false
      const d = load()
      const old = d.agents.find((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind)
      const rest = d.agents.filter((a) => a !== old)
      const base = old ?? { ...agent, kind, id: null }
      const { pick: _was, ...without } = base
      const next: Data["agents"][number] = id === null ? without : { ...without, pick: id }
      // A record that says nothing any more (no pin, no choice) is dropped.
      const empty = next.id === null && next.started !== true && next.pick === undefined
      await save({ ...d, agents: empty ? rest : trimAgents([...rest, next], isFollowing) })
      return true
    },
    pickOf: (agent, kind) => (deps.enabled() ? (load().agents.find((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind)?.pick ?? null) : null),
    hasStarted: (agent, kind) => deps.enabled() && load().agents.some((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind && a.started === true),
    agentChoice: (agent, kind) => (deps.enabled() ? (load().agents.find((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind)?.id ?? null) : null),
    async setSpace(space, kind, id) {
      if (!deps.enabled() || (id !== null && id !== USUAL_LOGIN && !kindOf(load(), kind).accounts.some((a) => a.id === id))) return
      const d = load()
      const rest = d.spaces.filter((s) => !(s.id === space.id && s.label === space.label && s.kind === kind))
      await save({ ...d, spaces: id === null ? rest : [...rest, { ...space, kind, accountId: id }] })
    },
    spaceChoice: (space, kind) => (deps.enabled() ? (load().spaces.find((s) => s.id === space.id && s.label === space.label && s.kind === kind)?.accountId ?? null) : null),
    async renameAgent(agent, oldName) {
      const d = load()
      const mine = (a: Data["agents"][number]): boolean => a.paneId === agent.paneId && a.name === oldName
      if (!d.agents.some(mine)) return
      await save({ ...d, agents: d.agents.map((a) => (mine(a) ? { ...a, name: agent.name } : a)) })
    },
    async relabelSpace(space, label) {
      if (!deps.enabled()) return
      const d = load()
      if (!d.spaces.some((s) => s.id === space.id && s.label === space.label)) return
      await save({ ...d, spaces: d.spaces.map((s) => (s.id === space.id && s.label === space.label ? { ...s, label } : s)) })
    },
    startedAccount(agent, kind) {
      if (!deps.enabled()) return null
      const id = load().agents.find((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind && a.started === true)?.id ?? null
      const k = kindOf(load(), kind)
      return id === null ? null : (k.accounts.find((a) => a.id === id) ?? k.kept.find((a) => a.id === id) ?? null)
    },
    switchPlan(agent, kind) {
      if (!deps.enabled() || !deps.readings) return null
      const d = load()
      const k = kindOf(d, kind)
      if (!k.fallback || k.accounts.length === 0) return null
      const pinned = d.agents.find((a) => a.paneId === agent.paneId && a.name === agent.name && a.kind === kind && a.started === true)
      const current = pinned?.id ?? null
      const list = [{ id: null, label: "Usual login" }, ...k.accounts]
      const target = switchTarget(current, list.map((a) => a.id), deps.readings(kind, list), (deps.now ?? Date.now)())
      if (target === null) return null
      const label = (id: string | null): string => list.find((a) => a.id === id)?.label ?? "Usual login"
      return { id: target.to, label: label(target.to), from: label(current), until: target.until }
    },
    moveTo(agent, kind, id) {
      moves.set(`${agent.paneId}\n${agent.name}\n${kind}`, id)
    },
    clearMove(agent) {
      for (const key of [...moves.keys()]) if (key.startsWith(`${agent.paneId}\n${agent.name}\n`)) moves.delete(key)
    },
    users: (kind, id) => (deps.enabled() ? load().agents.filter((a) => a.kind === kind && (a.id === id || a.pick === id)).map((a) => a.name) : []),
    folderPreview(run) {
      if (!deps.enabled()) return null
      const d = load()
      const k = kindOf(d, run.kind)
      const pinned = d.agents.find((a) => a.paneId === run.agent.paneId && a.name === run.agent.name && a.kind === run.kind)
      const space = d.spaces.find((s) => s.id === run.space.id && s.label === run.space.label && s.kind === run.kind)?.accountId ?? null
      const id = resolveAccountId({ agent: choiceOf(pinned), space, global: k.defaultId, lead: false }, (x) => k.accounts.some((a) => a.id === x))
      return id === null ? null : folder(run.kind, id)
    },
    folderFor(run) {
      const follows = isFollowing(run.kind) && !run.fresh
      if (!deps.enabled() && !follows) {
        // A fresh start of a following kind with the setting off runs on the usual login, so an old account pin is replaced: the next resume finds the thread there.
        const old = isFollowing(run.kind) && run.fresh ? load().agents.find((a) => a.paneId === run.agent.paneId && a.name === run.agent.name && a.kind === run.kind && a.id !== null) : undefined
        if (old !== undefined) void save({ ...load(), agents: trimAgents([...load().agents.filter((a) => a !== old), { ...run.agent, kind: run.kind, id: null, started: true as const, ...keepPick(old) }], isFollowing) }).catch(() => undefined)
        return { folder: null }
      }
      const d = load()
      const k = kindOf(d, run.kind)
      const pinned = d.agents.find((a) => a.paneId === run.agent.paneId && a.name === run.agent.name && a.kind === run.kind)
      if (follows) {
        // A resume stays on the account the agent started on. Never the space or default choice, never a fallback.
        if (pinned?.started === true && pinned.id !== null) {
          if (!deps.enabled()) return { folder: null, refuse: "off" }
          return known(run.kind, pinned.id) ? { folder: folder(run.kind, pinned.id) } : { folder: null, refuse: "gone" }
        }
        // Started on the usual login: no pin is needed. An unstarted choice left on the agent is replaced, so it is not mistaken for a start.
        if (deps.enabled() && pinned !== undefined && pinned.started !== true) void save({ ...d, agents: trimAgents([...d.agents.filter((a) => a !== pinned), { ...run.agent, kind: run.kind, id: null, started: true as const, ...keepPick(pinned) }], isFollowing) }).catch(() => undefined)
        return { folder: null }
      }
      // A removed account still counts for the agent that started on it (resume); a new choice needs a live one.
      const live = (id: string): boolean => k.accounts.some((a) => a.id === id)
      const space = d.spaces.find((s) => s.id === run.space.id && s.label === run.space.label && s.kind === run.kind)?.accountId ?? null
      const fixed = pinned?.started === true && !run.fresh
      const chosen = fixed ? (pinned.id !== null && known(run.kind, pinned.id) ? pinned.id : null) : resolveAccountId({ agent: choiceOf(pinned), space, global: k.defaultId, lead: run.lead }, live)
      // A move decided at the usage limit (moveTo) wins once, for a new session only; a removed account is not used.
      const moveKey = `${run.agent.paneId}\n${run.agent.name}\n${run.kind}`
      const moved = run.fresh && moves.has(moveKey) ? moves.get(moveKey) : undefined
      if (run.fresh) moves.delete(moveKey)
      const base = moved !== undefined && (moved === null || live(moved)) ? moved : chosen
      let id = base
      let note: string | undefined
      // Fallback: only a new session (never a start on an existing one), never the lead, never across kinds; a fresh snapshot of the readings is taken now.
      if (!fixed && run.fresh && !run.lead && k.fallback && k.accounts.length > 0 && deps.readings) {
        const list = [{ id: null, label: "Default" }, ...k.accounts]
        const readings = deps.readings(run.kind, list)
        const now = (deps.now ?? Date.now)()
        const pick = pickAccount(base, list.map((a) => a.id), readings, now)
        if (pick.moved) {
          id = pick.id
          const window = fullWindow(readings.find((r) => r.id === base), now)
          const label = (x: string | null): string => list.find((a) => a.id === x)?.label ?? "Default"
          if (window) note = fallbackNote(label(id), label(base), window)
        }
      }
      if (!fixed) {
        // Pin on the first run; the write is queued and a failure only means the next run decides again.
        const rest = d.agents.filter((a) => a !== pinned)
        void save({ ...d, agents: trimAgents([...rest, { ...run.agent, kind: run.kind, id, started: true as const, ...keepPick(pinned) }], isFollowing) }).catch(() => undefined)
      }
      return { folder: id === null ? null : folder(run.kind, id), ...(note === undefined ? {} : { note }) }
    },
  }
}
