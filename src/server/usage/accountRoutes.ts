import type { FastifyInstance } from "fastify"
import { accountOwnerLabel, isAccountId, type Account } from "../../shared/accounts.js"
import { isRecord } from "../../shared/guards.js"
import type { AccountsStore } from "./accountsStore.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"

export interface AccountRouteDeps {
  store: AccountsStore
  // The kinds that can have added accounts (their adapter names a login folder variable).
  kinds: () => readonly string[]
  withFreshSnapshot: WithFreshSnapshot
  // Called after the list of accounts changed (usage reads follow it).
  changed?: () => void
  // The kind's label, for the limits owner shown per account.
  kindLabel?: (kind: string) => string
  // Where the owner signs in: the command to run with this folder, for the kind; absent when not known.
  signIn?: (kind: string, folder: string) => { command: string; env: Record<string, string> } | null
}

export interface AccountView extends Account {
  // The label its limits are kept under (see usage accounts).
  owner: string
  // Names of the agents using it.
  users: string[]
  // How to sign in into its folder; the owner runs it in a terminal. Got6 never handles the login.
  signIn: { command: string; env: Record<string, string>; folder: string } | null
}

export interface AccountsView {
  enabled: boolean
  kinds: { kind: string; label: string; fallback: boolean; accounts: AccountView[]; kept: AccountView[] }[]
}

const BODY_LIMIT = 1024

// Multiple accounts (beta). Owner only, never the lead's calls. Off: nothing is read or written, every change is refused.
export function registerAccountRoutes(app: FastifyInstance, deps: AccountRouteDeps): void {
  const { store, withFreshSnapshot } = deps
  const known = (kind: string): boolean => deps.kinds().includes(kind)

  app.get("/api/accounts", async () => {
    if (!store.enabled()) return { enabled: false, kinds: [] } satisfies AccountsView
    const kinds = deps.kinds().map((kind) => {
      const label = deps.kindLabel?.(kind) ?? kind
      const one = (account: Account): AccountView => {
        const folder = store.folderOf(kind, account.id)
        const hint = folder === null ? null : (deps.signIn?.(kind, folder) ?? null)
        return { ...account, owner: accountOwnerLabel(label, account.label), users: store.users(kind, account.id), signIn: hint === null || folder === null ? null : { ...hint, folder } }
      }
      const found = store.kind(kind)
      return { kind, label, fallback: found.fallback, accounts: found.accounts.map(one), kept: found.kept.map(one) }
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
      if (done) deps.changed?.()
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

  // The space's home account for a kind; null goes back to the default.
  app.put("/api/spaces/:workspaceId/account", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const body = request.body
      const kind = isRecord(body) && typeof body.kind === "string" ? body.kind : ""
      const refused = guard(request, kind)
      if (refused) return reply.code(refused.code).send({ error: refused.error })
      const id = isRecord(body) ? body.accountId : undefined
      if (id !== null && !isAccountId(id)) return reply.code(400).send({ error: "bad_account" })
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      if (id !== null && !store.kind(kind).accounts.some((a) => a.id === id)) return reply.code(404).send({ error: "no_account" })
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
