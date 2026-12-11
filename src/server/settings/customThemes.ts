import { randomBytes } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkThemeName, isCustomThemeId, MAX_CUSTOM_THEMES, MAX_DRAFTS, type CustomTheme } from "../../shared/customThemes.js"
import { validateTokens, type ThemeTokens } from "../../shared/themes.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// The owner's own themes, kept as tokens in themes.json in the data folder. Tokens were checked by the caller (checkCustomTheme).

export type AddCustomResult = { ok: true; theme: CustomTheme } | { ok: false; error: "full" | "drafts_full" }

export interface CustomThemes {
  list(): readonly CustomTheme[]
  // A draft is the lead's proposal; the owner keeps it, edits it or deletes it.
  add(input: { name: string; tokens: ThemeTokens }, options: { draft: boolean }): Promise<AddCustomResult>
  // Editing a draft keeps it. Null when the id is not there.
  update(id: string, patch: { name?: string; tokens?: ThemeTokens }): Promise<CustomTheme | null>
  keep(id: string): Promise<CustomTheme | null>
  remove(id: string): Promise<boolean>
}

const FILE = "themes.json"

export interface MemoryDeps {
  persist: (text: string) => Promise<void>
  initial: readonly CustomTheme[]
  now?: () => string
  newId?: () => string
}

export function createMemoryCustomThemes(deps: MemoryDeps): CustomThemes {
  const { persist, now = () => new Date().toISOString(), newId = () => `custom-${randomBytes(4).toString("hex")}` } = deps
  let themes: readonly CustomTheme[] = deps.initial
  let queue: Promise<unknown> = Promise.resolve()
  // One change at a time, each on the latest list; the list only changes once the file is written.
  const change = <T>(run: (current: readonly CustomTheme[]) => { next: readonly CustomTheme[]; result: T }): Promise<T> => {
    const job = queue.then(async () => {
      const { next, result } = run(themes)
      if (next !== themes) {
        await persist(JSON.stringify({ themes: next }, null, 2))
        themes = next
      }
      return result
    })
    queue = job.catch(() => undefined)
    return job
  }
  const replace = (current: readonly CustomTheme[], id: string, make: (theme: CustomTheme) => CustomTheme): { next: readonly CustomTheme[]; result: CustomTheme | null } => {
    const found = current.find((theme) => theme.id === id)
    if (found === undefined) return { next: current, result: null }
    const changed = make(found)
    return { next: current.map((theme) => (theme.id === id ? changed : theme)), result: changed }
  }
  return {
    list: () => themes,
    add: (input, options) =>
      change((current): { next: readonly CustomTheme[]; result: AddCustomResult } => {
        if (current.length >= MAX_CUSTOM_THEMES) return { next: current, result: { ok: false, error: "full" } }
        if (options.draft && current.filter((theme) => theme.draft).length >= MAX_DRAFTS) return { next: current, result: { ok: false, error: "drafts_full" } }
        const theme: CustomTheme = { id: newId(), name: input.name, tokens: input.tokens, draft: options.draft, createdAt: now() }
        return { next: [...current, theme], result: { ok: true, theme } }
      }),
    update: (id, patch) => change((current) => replace(current, id, (theme) => ({ ...theme, name: patch.name ?? theme.name, tokens: patch.tokens ?? theme.tokens, draft: false }))),
    keep: (id) => change((current) => replace(current, id, (theme) => ({ ...theme, draft: false }))),
    remove: (id) => change((current) => (current.some((theme) => theme.id === id) ? { next: current.filter((theme) => theme.id !== id), result: true } : { next: current, result: false })),
  }
}

// Entries that are not well-formed are dropped; the colours must still be valid tokens.
function parseFile(raw: string | null): CustomTheme[] {
  try {
    const data: unknown = JSON.parse(raw ?? "")
    const list = isRecord(data) && Array.isArray(data.themes) ? data.themes : []
    const themes: CustomTheme[] = []
    for (const item of list) {
      if (!isRecord(item) || !isCustomThemeId(item.id)) continue
      const name = checkThemeName(item.name)
      const tokens = validateTokens(item.tokens)
      if (name === null || tokens === null) continue
      themes.push({ id: item.id, name, tokens, draft: item.draft === true, createdAt: typeof item.createdAt === "string" ? item.createdAt : "" })
    }
    return themes.slice(0, MAX_CUSTOM_THEMES)
  } catch {
    return []
  }
}

export async function openCustomThemes(dir: string): Promise<CustomThemes> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createMemoryCustomThemes({ persist: (text) => writeAtomically(file, text), initial: parseFile(await readOptional(file)) })
}
