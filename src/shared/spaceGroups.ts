// A sidebar section the owner names; the app keeps them.
export interface SpaceGroup {
  id: string
  name: string
  // One emoji shown before the name, or "" for none.
  emoji: string
  collapsed: boolean
  // Ids of the open spaces in it.
  spaceIds: string[]
}

export const MAX_GROUPS = 30
export const MAX_GROUP_NAME = 40

export type GroupNameCheck = { ok: true; name: string } | { ok: false; error: "bad_name" | "name_taken" }

const LINE_SEPARATORS = [0x2028, 0x2029]

function hasLineBreakOrControl(text: string): boolean {
  return [...text].some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code < 0x20 || code === 0x7f || LINE_SEPARATORS.includes(code)
  })
}

export function checkGroupName(raw: unknown, others: readonly string[]): GroupNameCheck {
  if (typeof raw !== "string" || hasLineBreakOrControl(raw)) return { ok: false, error: "bad_name" }
  const name = raw.trim()
  if (name.length === 0 || name.length > MAX_GROUP_NAME) return { ok: false, error: "bad_name" }
  if (others.some((other) => other.toLowerCase() === name.toLowerCase())) return { ok: false, error: "name_taken" }
  return { ok: true, name }
}
