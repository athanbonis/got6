export const MAX_HELPER_NAME = 60

// What a helper is shown as: its task in one short plain line, or else its type.
export function helperName(task: unknown, fallback: string): string {
  const name = typeof task === "string" ? plainLine(task) : ""
  return name || plainLine(fallback)
}

// One plain line, cut to max characters.
export function plainLine(text: string, max = MAX_HELPER_NAME): string {
  const flat = text.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim()
  const chars = Array.from(flat)
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : flat
}
