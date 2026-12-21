// Where Claude's current model ids come from. Most people sign in to the claude CLI with a subscription, which gives no models
// list Got6 may use, so the source everyone can read is the public models page: its "Claude API ID" row names the newest
// model of each family (https://platform.claude.com/docs/en/models/overview.md). With an API key in Got6's own environment and
// no other address, Anthropic's GET /v1/models is asked first (https://platform.claude.com/docs/en/api/models/list).
// The key is only sent in its header, never kept, logged or returned.

export const CLAUDE_MODELS_PAGE = "https://platform.claude.com/docs/en/models/overview.md"
export const CLAUDE_MODELS_API = "https://api.anthropic.com/v1/models?limit=1000"
const TIMEOUT_MS = 10_000
const MAX_BYTES = 2 * 1024 * 1024

export type ModelsFetch = (url: string, init: { method: "GET"; headers: Record<string, string>; redirect: "error"; signal: AbortSignal }) => Promise<{ ok: boolean; text: () => Promise<string> }>

const ID = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-(\d{8}))?$/

// The ids in the page's "Claude API ID" table row; null when the row is missing or names no Claude id.
export function idsFromModelsPage(markdown: string): string[] | null {
  const row = markdown.split("\n").find((line) => /^\|\s*Claude API ID\s*\|/.test(line))
  if (row === undefined) return null
  const ids = [...row.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "").filter((id) => ID.test(id))
  return ids.length > 0 ? ids : null
}

// The ids of a /v1/models answer ({ data: [{ id }] }); null when it is not that shape.
export function idsFromModelsApi(text: string): string[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const data = typeof parsed === "object" && parsed !== null ? (parsed as { data?: unknown }).data : undefined
  if (!Array.isArray(data)) return null
  const ids = data.flatMap((item: unknown) => {
    const id = typeof item === "object" && item !== null ? (item as { id?: unknown }).id : undefined
    return typeof id === "string" && ID.test(id) ? [id] : []
  })
  return ids.length > 0 ? ids : null
}

// The newest id of each family, in the order given; families with no id are left out. A dateless id wins over a dated one of
// the same version.
export function newestPerFamily(ids: readonly string[], families: readonly string[]): string[] {
  const rank = (id: string): [number, number, number] | null => {
    const match = ID.exec(id)
    if (match === null) return null
    return [Number(match[2]), Number(match[3] ?? -1), match[4] === undefined ? 1 : 0]
  }
  return families.flatMap((family) => {
    let best: { id: string; rank: [number, number, number] } | null = null
    for (const id of ids) {
      if (ID.exec(id)?.[1] !== family) continue
      const next = rank(id)
      if (next === null) continue
      if (best === null || next[0] > best.rank[0] || (next[0] === best.rank[0] && (next[1] > best.rank[1] || (next[1] === best.rank[1] && next[2] > best.rank[2])))) best = { id, rank: next }
    }
    return best === null ? [] : [best.id]
  })
}

// The family of a Claude id ("claude-opus-5-5" → "opus"), for an older id the list no longer has.
export function claudeFamilyOf(id: string): string | null {
  return ID.exec(id)?.[1] ?? null
}

async function getText(doFetch: ModelsFetch, url: string, headers: Record<string, string>): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await doFetch(url, { method: "GET", headers, redirect: "error", signal: controller.signal })
    if (!response.ok) return null
    const text = await response.text()
    return text.length > MAX_BYTES ? null : text
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// The current Claude ids: the API with a key, else (or when it fails) the public page; null when neither answers usefully.
export async function loadClaudeModelIds(env: NodeJS.ProcessEnv, doFetch: ModelsFetch): Promise<string[] | null> {
  const key = env.ANTHROPIC_API_KEY?.trim()
  if (key && !env.ANTHROPIC_BASE_URL) {
    const text = await getText(doFetch, CLAUDE_MODELS_API, { accept: "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" })
    const ids = text === null ? null : idsFromModelsApi(text)
    if (ids !== null) return ids
  }
  const page = await getText(doFetch, CLAUDE_MODELS_PAGE, { accept: "text/markdown" })
  return page === null ? null : idsFromModelsPage(page)
}
