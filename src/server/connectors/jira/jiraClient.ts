import { isRecord } from "../../../shared/guards.js"

// A small read-only Jira Cloud REST client (v3). GET only. The token goes in the Authorization header and nowhere else: it is
// never in a URL, an error text or a return value.

export interface JiraCreds {
  site: string
  email: string
  token: string
}

export interface JiraResponse {
  status: number
  text(): Promise<string>
}
export type JiraFetch = (url: string, init: { method: "GET"; headers: Record<string, string>; signal?: AbortSignal }) => Promise<JiraResponse>

export type JiraResult = { ok: true; body: unknown } | { ok: false; error: string }

const TIMEOUT_MS = 20_000
const MAX_BODY = 2 * 1024 * 1024
export const MAX_RESULTS = 25

// "x.atlassian.net" or "https://x.atlassian.net/" to "https://x.atlassian.net"; null when it is not an https site address.
export function normalizeSite(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = value.trim()
  if (text === "" || text.length > 200) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.hostname === "") return null
    return url.origin
  } catch {
    return null
  }
}

export const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,30}-\d{1,9}$/

function failure(status: number): string {
  if (status === 401) return "error: Jira refused the sign-in (check the email and API token in Settings)"
  if (status === 403) return "error: Jira says this account may not see that"
  if (status === 404) return "error: Jira could not find that (check the key, or the site address)"
  if (status === 400) return "error: Jira did not accept that request (check the JQL)"
  if (status === 429) return "error: Jira is rate limiting; try again in a minute"
  return `error: Jira answered ${status}`
}

export function createJiraClient(getCreds: () => JiraCreds | null, fetchImpl: JiraFetch) {
  async function get(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<JiraResult> {
    const creds = getCreds()
    if (creds === null) return { ok: false, error: "error: Jira is not set up" }
    const url = `${creds.site}${path}?${new URLSearchParams(params).toString()}`
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    try {
      const answer = await fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Basic ${Buffer.from(`${creds.email}:${creds.token}`).toString("base64")}`, Accept: "application/json" },
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      })
      if (answer.status < 200 || answer.status > 299) return { ok: false, error: failure(answer.status) }
      const text = await answer.text()
      if (text.length > MAX_BODY) return { ok: false, error: "error: Jira's answer was too large" }
      const body: unknown = JSON.parse(text)
      return isRecord(body) ? { ok: true, body } : { ok: false, error: "error: Jira's answer was not understood" }
    } catch {
      return { ok: false, error: "error: could not reach Jira" }
    }
  }

  const FIELDS = "summary,status,assignee,updated"
  return {
    search: (jql: string, max: number, signal?: AbortSignal) => get("/rest/api/3/search/jql", { jql, maxResults: String(max), fields: FIELDS }, signal),
    issue: (key: string, signal?: AbortSignal) => get(`/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: `${FIELDS},issuetype,priority,reporter,labels,description` }, signal),
    comments: (key: string, max: number, signal?: AbortSignal) => get(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { maxResults: String(max), orderBy: "-created" }, signal),
  }
}

export type JiraClient = ReturnType<typeof createJiraClient>
