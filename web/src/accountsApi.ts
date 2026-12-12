import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"
import { isAccountsList, type AccountsList } from "./accountsView.js"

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
