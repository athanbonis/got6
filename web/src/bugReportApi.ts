import { apiFetch } from "./apiFetch.js"
import { failureOf, type FileFailure, type PreviewView } from "./bugReportText.js"

export interface ReportFields {
  what: string
  expected: string
}

export type PreviewResult = { ok: true; view: PreviewView } | { ok: false; error: FileFailure }
export type FiledResult = { ok: true; url: string; repo: string } | { ok: false; error: FileFailure; message: string | null }

async function send(url: string, fields: ReportFields): Promise<Response> {
  return apiFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fields) })
}

function isPreview(value: unknown): value is PreviewView {
  return typeof value === "object" && value !== null && "title" in value && typeof value.title === "string" && "body" in value && typeof value.body === "string" && "repo" in value && typeof value.repo === "string"
}

export async function previewReport(fields: ReportFields): Promise<PreviewResult> {
  try {
    const response = await send("/api/bug-report/preview", fields)
    const body: unknown = await response.json().catch(() => null)
    if (response.ok && isPreview(body)) return { ok: true, view: body }
    return { ok: false, error: failureOf(response.status, typeof body === "object" && body !== null && "error" in body ? body.error : null) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fileReport(fields: ReportFields): Promise<FiledResult> {
  try {
    const response = await send("/api/bug-report/file", fields)
    const body: unknown = await response.json().catch(() => null)
    if (response.ok && typeof body === "object" && body !== null && "url" in body && typeof body.url === "string" && "repo" in body && typeof body.repo === "string") return { ok: true, url: body.url, repo: body.repo }
    const error = typeof body === "object" && body !== null && "error" in body ? body.error : null
    const message = typeof body === "object" && body !== null && "message" in body && typeof body.message === "string" ? body.message : null
    return { ok: false, error: failureOf(response.status, error), message }
  } catch {
    return { ok: false, error: "network", message: null }
  }
}

export async function fetchDraft(id: string): Promise<PreviewView | null> {
  try {
    const response = await apiFetch(`/api/bug-report/drafts/${encodeURIComponent(id)}`, { cache: "no-store" })
    const body: unknown = await response.json().catch(() => null)
    return response.ok && isPreview(body) ? body : null
  } catch {
    return null
  }
}
