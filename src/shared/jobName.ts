// Shared by the page and the lead's start_agent.

const NAME_WORDS = 4
const NAME_MAX = 24

// A short, branch-safe agent name from the job's first words, not one in use.
export function dispatchName(text: string, taken: readonly string[]): string {
  const words = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word !== "")
  const base = words.slice(0, NAME_WORDS).join("-").slice(0, NAME_MAX).replace(/-+$/, "") || "job"
  const used = new Set(taken.map((name) => name.toLowerCase()))
  if (!used.has(base)) return base
  let index = 2
  while (used.has(`${base}-${index}`)) index++
  return `${base}-${index}`
}
