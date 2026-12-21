import { isRecord } from "../../shared/guards.js"
import { checkModelId } from "../engine/claude/claudeProviders.js"

// The Test button: asks an entry's own saved address for its models list. It shows that the address answers, not that a
// Claude run works. Never follows a redirect (it could carry the key elsewhere), reads a capped answer, and never returns
// the answer's text or the key: only a count, model ids that pass the model-id check, or a short code.

export interface ProbeResponse {
  status: number
  body: ReadableStream<Uint8Array> | null
}
export type ProbeFetch = (url: string, init: { method: "GET"; headers: Record<string, string>; redirect: "manual"; signal: AbortSignal }) => Promise<ProbeResponse>

export type ProbeError = "no_answer" | "timeout" | "redirect" | "refused_key" | "status" | "too_large" | "not_a_list"
export type ProbeResult = { ok: true; count: number; models: string[] } | { ok: false; error: ProbeError; status?: number; keySent?: boolean }

export const PROBE_TIMEOUT_MS = 5000
// OpenRouter's full list is near 1 MB.
export const PROBE_MAX_BYTES = 2 * 1024 * 1024
const MAX_MODELS = 100

// One short line for the page. No part of the answer is in it.
export function probeText(result: ProbeResult): string {
  if (result.ok) return result.count === 1 ? "Answers: 1 model listed." : `Answers: ${result.count} models listed.`
  switch (result.error) {
    case "timeout": return "No answer within 5 seconds."
    case "no_answer": return "Could not connect to that address."
    case "redirect": return "That address redirects; Got6 does not follow it."
    case "refused_key": return result.keySent === false ? "That address wants a key. Add one and test again." : `That address refused the key${result.status === undefined ? "" : ` (${result.status})`}.`
    case "status": return `That address answered with status ${result.status ?? "?"}.`
    case "too_large": return "The answer was too large to read."
    case "not_a_list": return "It answered, but not with a models list."
  }
}

export async function readCapped(body: ReadableStream<Uint8Array> | null, max: number = PROBE_MAX_BYTES): Promise<string | null> {
  if (body === null) return ""
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.length
      if (size > max) return null
      chunks.push(next.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(chunks).toString("utf8")
}

// The model ids and the count from a models list: OpenAI and Anthropic style ({data: [{id}]}) or Ollama's ({models: [{name}]}).
export function modelsOf(parsed: unknown): { count: number; models: string[] } | null {
  if (!isRecord(parsed)) return null
  const list = Array.isArray(parsed.data) ? parsed.data : Array.isArray(parsed.models) ? parsed.models : null
  if (list === null) return null
  const models = list.flatMap((item) => {
    const id = isRecord(item) ? (typeof item.id === "string" ? item.id : item.name) : item
    return typeof id === "string" && checkModelId(id) !== null ? [id.trim()] : []
  })
  return { count: list.length, models: models.slice(0, MAX_MODELS) }
}

export async function probeModels(target: { baseUrl: string; key: string | null }, doFetch: ProbeFetch, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<ProbeResult> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  // Whatever the fetch does with the signal, the answer comes within the time.
  const late = new Promise<ProbeResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve({ ok: false, error: "timeout" })
    }, timeoutMs)
  })
  const ask = async (): Promise<ProbeResult> => {
    try {
      const headers: Record<string, string> = { accept: "application/json" }
      if (target.key !== null) headers.authorization = `Bearer ${target.key}`
      const response = await doFetch(`${target.baseUrl.replace(/\/+$/, "")}/v1/models`, { method: "GET", headers, redirect: "manual", signal: controller.signal })
      if (response.status >= 300 && response.status < 400) return { ok: false, error: "redirect" }
      if (response.status === 401 || response.status === 403) return { ok: false, error: "refused_key", status: response.status, keySent: target.key !== null }
      if (response.status < 200 || response.status >= 300) return { ok: false, error: "status", status: response.status }
      const text = await readCapped(response.body)
      if (text === null) return { ok: false, error: "too_large" }
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return { ok: false, error: "not_a_list" }
      }
      const found = modelsOf(parsed)
      return found === null ? { ok: false, error: "not_a_list" } : { ok: true, ...found }
    } catch {
      return { ok: false, error: controller.signal.aborted ? "timeout" : "no_answer" }
    }
  }
  try {
    return await Promise.race([ask(), late])
  } finally {
    clearTimeout(timer)
  }
}
