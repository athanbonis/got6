import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"
import { isAccountStatus, isAccountsList, isFoundFolder, parseStatuses, type AccountsList, type KindStatuses } from "./accountsView.js"
import type { AccountStatus, FoundFolder } from "../../src/shared/accounts.js"

// Multiple accounts (beta): the calls the Settings and space pages make. Errors are short codes.

export type AccountResult = { ok: true } | { ok: false; error: string; agents?: string[] }

async function body(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function change(url: string, method: string, payload?: object): Promise<AccountResult> {
  try {
    const response = await apiFetch(url, { method, ...(payload === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }) })
    if (response.ok) return { ok: true }
    const found = await body(response)
    const error = isRecord(found) && typeof found.error === "string" ? found.error : "failed"
    const agents = isRecord(found) && Array.isArray(found.agents) ? found.agents.filter((a): a is string => typeof a === "string") : undefined
    return agents ? { ok: false, error, agents } : { ok: false, error }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchAccounts(): Promise<AccountsList | null> {
  try {
    const response = await apiFetch("/api/accounts", { cache: "no-store" })
    if (!response.ok) return null
    const found = await body(response)
    return isAccountsList(found) ? found : null
  } catch {
    return null
  }
}

const kindUrl = (kind: string): string => `/api/accounts/${encodeURIComponent(kind)}`

export const addAccount = (kind: string, label: string): Promise<AccountResult> => change(kindUrl(kind), "POST", { label })
export const addFolderAccount = (kind: string, label: string, folder: string): Promise<AccountResult> => change(`${kindUrl(kind)}/folder`, "POST", { label, folder })
export const openSignIn = (kind: string, id: string): Promise<AccountResult> => change(`${kindUrl(kind)}/${encodeURIComponent(id)}/sign-in`, "POST", {})
export const removeAccount = (kind: string, id: string, confirm: boolean): Promise<AccountResult> => change(`${kindUrl(kind)}/${encodeURIComponent(id)}`, "DELETE", confirm ? { confirm: true } : {})
export const deleteLoginData = (kind: string, id: string): Promise<AccountResult> => change(`${kindUrl(kind)}/${encodeURIComponent(id)}/delete-login-data`, "POST", { confirm: true })
export const setAccountFallback = (kind: string, on: boolean): Promise<AccountResult> => change(`${kindUrl(kind)}/fallback`, "PUT", { on })
export const setDefaultAccount = (kind: string, accountId: string | null): Promise<AccountResult> => change(`${kindUrl(kind)}/default`, "PUT", { accountId })
export const setSpaceAccount = (workspaceId: string, kind: string, accountId: string | null): Promise<AccountResult> => change(`/api/spaces/${encodeURIComponent(workspaceId)}/account`, "PUT", { kind, accountId })
export const setAgentAccount = (paneId: string, accountId: string | null): Promise<AccountResult> => change(`/api/agents/${encodeURIComponent(paneId)}/account`, "PUT", { accountId })

// The space's home account per kind (null: the default).
export async function fetchSpaceAccounts(workspaceId: string): Promise<Record<string, string | null> | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/account`, { cache: "no-store" })
    if (!response.ok) return null
    const found = await body(response)
    if (!isRecord(found) || !isRecord(found.choices)) return null
    return Object.fromEntries(Object.entries(found.choices).map(([kind, id]) => [kind, typeof id === "string" ? id : null]))
  } catch {
    return null
  }
}

async function getJson(url: string): Promise<unknown> {
  try {
    const response = await apiFetch(url, { cache: "no-store" })
    return response.ok ? await body(response) : null
  } catch {
    return null
  }
}

export type LoginState = "none" | "waiting" | "done" | "failed"
const LOGIN_STATES: readonly string[] = ["none", "waiting", "done", "failed"]

// Browser sign-in: starts the agent's own login in the background. url: the sign-in page link, when it printed one.
export async function startBrowserSignIn(kind: string, id: string): Promise<{ ok: true; state: LoginState; url: string | null } | { ok: false; error: string }> {
  try {
    const response = await apiFetch(`${kindUrl(kind)}/${encodeURIComponent(id)}/browser-sign-in`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
    const found = await body(response)
    if (!response.ok) return { ok: false, error: isRecord(found) && typeof found.error === "string" ? found.error : "failed" }
    if (!isRecord(found) || typeof found.state !== "string" || !LOGIN_STATES.includes(found.state)) return { ok: false, error: "failed" }
    return { ok: true, state: found.state as LoginState, url: typeof found.url === "string" ? found.url : null }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchBrowserSignIn(kind: string, id: string): Promise<{ state: LoginState; error?: string } | null> {
  const found = await getJson(`${kindUrl(kind)}/${encodeURIComponent(id)}/browser-sign-in`)
  if (!isRecord(found) || typeof found.state !== "string" || !LOGIN_STATES.includes(found.state)) return null
  return typeof found.error === "string" ? { state: found.state as LoginState, error: found.error } : { state: found.state as LoginState }
}

export async function fetchAccountStatuses(): Promise<Record<string, KindStatuses>> {
  return parseStatuses(await getJson("/api/accounts/status"))
}

export async function fetchFoundFolders(kind: string): Promise<FoundFolder[]> {
  const found = await getJson(`${kindUrl(kind)}/found`)
  return isRecord(found) && Array.isArray(found.found) ? found.found.filter(isFoundFolder) : []
}

export async function fetchFoundStatus(kind: string, name: string): Promise<AccountStatus | null> {
  try {
    const response = await apiFetch(`${kindUrl(kind)}/found-status`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) })
    const found = response.ok ? await body(response) : null
    return isRecord(found) && isAccountStatus(found.status) ? found.status : null
  } catch {
    return null
  }
}
