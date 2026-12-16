import type { FastifyInstance } from "fastify"
import { accountOwnerLabel, isAccountId, USUAL_LOGIN, signInLine, type Account, type SignInShell } from "../../shared/accounts.js"
import { isRecord } from "../../shared/guards.js"
import type { AccountsStore } from "./accountsStore.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"
import type { TerminalResult } from "../shell/terminalWindow.js"
import type { AccountStatus, FoundFolder } from "../../shared/accounts.js"
import type { AccountProcesses, LoginRun } from "./accountLogin.js"
import { createStatusCache, keepStatusFields } from "./accountStatus.js"

// Browser sign-in, who is signed in, and login folders found in the home folder. Absent: none of these.
export interface AccountTools {
  processes: AccountProcesses
  // The agent's own login command for this folder; null when the kind has none.
  login: (kind: string, folder: string) => LoginRun | null
  // Reads who is signed in to a folder (null: the default account), uncached; null when it cannot be told.
  status: (kind: string, folder: string | null) => Promise<AccountStatus | null>
  // Login folders in the home folder by name, without the taken ones.
  found: (kind: string, taken: readonly string[]) => Promise<FoundFolder[]>
}

export interface AccountRouteDeps {
  store: AccountsStore
  // The kinds that can have added accounts (their adapter names a login folder variable).
  kinds: () => readonly string[]
  withFreshSnapshot: WithFreshSnapshot
  // Called after the list of accounts changed (usage reads follow it).
  changed?: () => void
  // The kind's label, for the limits owner shown per account.
  kindLabel?: (kind: string) => string
  // A short line for the kind's add form (what a new account starts without).
  kindNote?: (kind: string) => string | null
  // Where the owner signs in: the command to run with this folder, for the kind; absent when not known.
  signIn?: (kind: string, folder: string) => { command: string; env: Record<string, string> } | null
  // The shell the sign-in line is written for: this computer's (PowerShell on Windows).
  shell?: SignInShell
  // Opens a terminal window on this computer running the sign-in command with the account's env. Absent: copy only.
  openSignIn?: (run: { command: string; env: Record<string, string> }) => Promise<TerminalResult>
  tools?: AccountTools
  now?: () => number
}

export interface AccountView extends Account {
  // The label its limits are kept under (see usage accounts).
  owner: string
  // Names of the agents using it.
  users: string[]
  // How to sign in into its folder; the owner runs it in a terminal. Got6 never handles the login.
  // line: the whole line for shell (this computer's); window: Got6 can open a terminal with it; browser: Got6 can run
  // the agent's own login in the background, which opens the browser.
  signIn: { command: string; env: Record<string, string>; folder: string; line: string; shell: SignInShell; window: boolean; browser: boolean } | null
}

export interface AccountsView {
  enabled: boolean
  // defaultId: the account new starts use when nothing else picks one; null is the usual login.
  kinds: { kind: string; label: string; fallback: boolean; defaultId: string | null; note?: string; accounts: AccountView[]; kept: AccountView[] }[]
}

const BODY_LIMIT = 1024
const FOLDER_BODY_LIMIT = 4096
// One sign-in window per account in this time, so a double click opens one.
const WINDOW_GAP_MS = 3000

// Multiple accounts (beta). Owner only, never the lead's calls, except a space's home account. Off: nothing is read or written, every change is refused.
export function registerAccountRoutes(app: FastifyInstance, deps: AccountRouteDeps): void {
  const { store, withFreshSnapshot } = deps
  const known = (kind: string): boolean => deps.kinds().includes(kind)
  const shell = deps.shell ?? "posix"
  const opened = new Map<string, number>()
  const statuses = createStatusCache(deps.now ?? Date.now)
  const tools = deps.tools
  const live = (kind: string, id: string): boolean => isAccountId(id) && store.kind(kind).accounts.some((a) => a.id === id)
  const takenFolders = (kind: string): string[] => {
    const found = store.kind(kind)
    return [...found.accounts, ...found.kept].flatMap((a) => store.folderOf(kind, a.id) ?? [])
  }
  const readStatus = (key: string, kind: string, folder: string | null): Promise<AccountStatus | null> =>
    tools ? statuses.get(key, async () => {
      const found = await tools.status(kind, folder)
      return found === null ? null : keepStatusFields(found)
    }) : Promise.resolve(null)

  app.get("/api/accounts", async () => {
    if (!store.enabled()) return { enabled: false, kinds: [] } satisfies AccountsView
    const kinds = deps.kinds().map((kind) => {
      const label = deps.kindLabel?.(kind) ?? kind
      const one = (account: Account): AccountView => {
        const folder = store.folderOf(kind, account.id)
        const hint = folder === null ? null : (deps.signIn?.(kind, folder) ?? null)
        return { ...account, owner: accountOwnerLabel(label, account.label), users: store.users(kind, account.id), signIn: hint === null || folder === null ? null : { ...hint, folder, line: signInLine(hint, shell), shell, window: deps.openSignIn !== undefined, browser: deps.tools?.login(kind, folder) != null } }
      }
      const found = store.kind(kind)
      const note = deps.kindNote?.(kind) ?? null
      return { kind, label, fallback: found.fallback, defaultId: found.defaultId, ...(note === null ? {} : { note }), accounts: found.accounts.map(one), kept: found.kept.map(one) }
    })
    return { enabled: true, kinds } satisfies AccountsView
  })

  // Every change below: owner only, setting on, a kind that supports accounts.
  const guard = (request: Parameters<typeof fromLead>[0], kind: string): { code: number; error: string } | null => {
    if (fromLead(request)) return { code: 403, error: "forbidden" }
    if (!store.enabled()) return { code: 409, error: "off" }
    return known(kind) ? null : { code: 404, error: "not_found" }
  }

  app.post("/api/accounts/:kind", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const label = isRecord(request.body) ? request.body.label : undefined
    try {
      const account = await store.add(kind, typeof label === "string" ? label : "")
      if (account !== null) deps.changed?.()
      return account === null ? reply.code(400).send({ error: "bad_label" }) : reply.code(201).send(account)
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })

  // An existing login folder, by absolute path (e.g. one the owner already uses with its own env). Adding only checks it
  // is a folder. Got6 reads there only what plan usage and chat history need, read-only; it never writes or deletes there.
  app.post("/api/accounts/:kind/folder", { bodyLimit: FOLDER_BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const body = isRecord(request.body) ? request.body : {}
    try {
      const result = await store.addFolder(kind, typeof body.label === "string" ? body.label : "", body.folder)
      if ("error" in result) return reply.code(400).send({ error: result.error })
      deps.changed?.()
      return reply.code(201).send(result)
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })

  // Opens a terminal on this computer with the account's env, running the agent's sign-in command. The folder comes
  // only from the account records, never from the request. The owner signs in there; Got6 never sees it.
  app.post("/api/accounts/:kind/:id/sign-in", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const id = stringParam(request, "id")
    if (!deps.openSignIn) return reply.code(409).send({ error: "no_terminal" })
    if (!isAccountId(id) || !store.kind(kind).accounts.some((a) => a.id === id)) return reply.code(404).send({ error: "not_found" })
    const folder = store.folderOf(kind, id)
    const run = folder === null ? null : (deps.signIn?.(kind, folder) ?? null)
    if (run === null) return reply.code(409).send({ error: "no_sign_in" })
    const now = (deps.now ?? Date.now)()
    const key = `${kind}/${id}`
    if (now - (opened.get(key) ?? -Infinity) < WINDOW_GAP_MS) return reply.code(429).send({ error: "busy" })
    opened.set(key, now)
    const result = await deps.openSignIn(run)
    if (result.ok) return reply.code(204).send()
    opened.delete(key)
    return reply.code(result.error === "failed" ? 500 : 409).send({ error: result.error })
  })

  // Browser sign-in: runs the agent's own login command in the background, with no window, the account's env and its
  // input closed. The folder comes only from the account records. Answers with the sign-in page link when it printed
  // one (an https link on the kind's own hosts only); Got6 does not keep it. The page then asks for the state below.
  app.post("/api/accounts/:kind/:id/browser-sign-in", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const id = stringParam(request, "id")
    if (!live(kind, id)) return reply.code(404).send({ error: "not_found" })
    const folder = store.folderOf(kind, id)
    const run = tools && folder !== null ? tools.login(kind, folder) : null
    if (!tools || run === null) return reply.code(409).send({ error: "no_browser" })
    const key = `${kind}/${id}`
    const started = await tools.processes.startLogin(key, run, () => statuses.forget(key))
    if (!started.ok) return reply.code(429).send({ error: "busy" })
    return reply.send({ state: started.state, url: started.url })
  })

  app.get("/api/accounts/:kind/:id/browser-sign-in", async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const id = stringParam(request, "id")
    if (!tools || !live(kind, id)) return reply.code(404).send({ error: "not_found" })
    return reply.send(tools.processes.loginState(`${kind}/${id}`))
  })

  // Who is signed in, per account and for the default; kept in memory, read again at most once a minute.
  app.get("/api/accounts/status", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    if (!store.enabled() || !tools) return reply.send({ kinds: {} })
    const kinds: Record<string, { default: AccountStatus | null; accounts: Record<string, AccountStatus | null> }> = {}
    await Promise.all(
      deps.kinds().map(async (kind) => {
        const accounts = store.kind(kind).accounts
        const [first, ...rest] = await Promise.all([readStatus(`${kind}/default`, kind, null), ...accounts.map((a) => readStatus(`${kind}/${a.id}`, kind, store.folderOf(kind, a.id)))])
        kinds[kind] = { default: first ?? null, accounts: Object.fromEntries(accounts.map((a, i) => [a.id, rest[i] ?? null])) }
      }),
    )
    return reply.send({ kinds })
  })

  // Existing login folders in the home folder, found by name only; nothing inside them is opened.
  app.get("/api/accounts/:kind/found", async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    return reply.send({ found: tools ? await tools.found(kind, takenFolders(kind)) : [] })
  })

  // Who is signed in to a found folder, before adding it. The folder comes from the home folder's list by name, never
  // a path from the request. Runs only the agent's read-only status command there.
  app.post("/api/accounts/:kind/found-status", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const name = isRecord(request.body) ? request.body.name : undefined
    if (!tools || typeof name !== "string") return reply.code(404).send({ error: "not_found" })
    const found = (await tools.found(kind, takenFolders(kind))).find((f) => f.name === name)
    if (!found) return reply.code(404).send({ error: "not_found" })
    return reply.send({ status: await readStatus(`${kind}/found/${found.name}`, kind, found.folder) })
  })

  // Remove keeps the login folder, so the account's agents can still resume.
  app.delete("/api/accounts/:kind/:id", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const id = stringParam(request, "id")
    // Agents still on this account can only resume while its login folder stays; the owner confirms with their names shown.
    const users = store.users(kind, id)
    if (users.length > 0 && !(isRecord(request.body) && request.body.confirm === true)) return reply.code(409).send({ error: "in_use", agents: users })
    try {
      const done = await store.remove(kind, id)
      if (done) {
        // A login still running for it is stopped.
        tools?.processes.cancelLogin(`${kind}/${id}`)
        statuses.forget(`${kind}/${id}`)
        deps.changed?.()
      }
      return done ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })

  // Deletes the login folder of a removed account; needs an explicit confirm.
  app.post("/api/accounts/:kind/:id/delete-login-data", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    if (!isRecord(request.body) || request.body.confirm !== true) return reply.code(400).send({ error: "confirm_needed" })
    try {
      return (await store.deleteLoginData(kind, stringParam(request, "id"))) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
    } catch {
      return reply.code(500).send({ error: "delete_failed" })
    }
  })

  app.put("/api/accounts/:kind/fallback", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const on = isRecord(request.body) ? request.body.on : undefined
    if (typeof on !== "boolean") return reply.code(400).send({ error: "bad_value" })
    try {
      await store.setFallback(kind, on)
      return reply.code(204).send()
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })

  // The kind's default for new starts; null goes back to the usual login. Running agents keep theirs.
  app.put("/api/accounts/:kind/default", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const kind = stringParam(request, "kind")
    const refused = guard(request, kind)
    if (refused) return reply.code(refused.code).send({ error: refused.error })
    const id = isRecord(request.body) ? request.body.accountId : undefined
    if (id !== null && !isAccountId(id)) return reply.code(400).send({ error: "bad_account" })
    try {
      if (!(await store.setDefault(kind, id))) return reply.code(404).send({ error: "no_account" })
      deps.changed?.()
      return reply.code(204).send()
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })

  // The space's home account for a kind; null goes back to the default. The lead may set it too (its create_space and
  // set_space_account tools); every other account route stays the owner's.
  app.put("/api/spaces/:workspaceId/account", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const body = request.body
      const kind = isRecord(body) && typeof body.kind === "string" ? body.kind : ""
      const refused = !store.enabled() ? { code: 409, error: "off" } : known(kind) ? null : { code: 404, error: "not_found" }
      if (refused) return reply.code(refused.code).send({ error: refused.error })
      const id = isRecord(body) ? body.accountId : undefined
      if (id !== null && id !== USUAL_LOGIN && !isAccountId(id)) return reply.code(400).send({ error: "bad_account" })
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      if (id !== null && id !== USUAL_LOGIN && !store.kind(kind).accounts.some((a) => a.id === id)) return reply.code(404).send({ error: "no_account" })
      try {
        await store.setSpace(space, kind, id)
        return reply.code(204).send()
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
    }),
  )

  // The space's home account per kind (null: the default), for the picker.
  app.get("/api/spaces/:workspaceId/account", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      if (!store.enabled()) return reply.send({ choices: {} })
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      return reply.send({ choices: Object.fromEntries(deps.kinds().map((kind) => [kind, store.spaceChoice(space, kind)])) })
    }),
  )

  // An agent's own account, only before its first run: an agent keeps the account it started on, for resume.
  app.put("/api/agents/:paneId/account", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      if (!agent) return reply.code(404).send({ error: "not_found" })
      const refused = guard(request, agent.agentType)
      if (refused) return reply.code(refused.code).send({ error: refused.error })
      const id = isRecord(request.body) ? request.body.accountId : undefined
      if (id !== null && !isAccountId(id)) return reply.code(400).send({ error: "bad_account" })
      if (id !== null && !store.kind(agent.agentType).accounts.some((a) => a.id === id)) return reply.code(404).send({ error: "no_account" })
      if (store.hasStarted({ paneId: agent.paneId, name: agent.name }, agent.agentType)) return reply.code(409).send({ error: "started" })
      try {
        await store.setAgent({ paneId: agent.paneId, name: agent.name }, agent.agentType, id)
        return reply.code(204).send()
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
    }),
  )
}
