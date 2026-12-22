// The previewable files (.md, .html, .htm) a turn wrote, so its reply can show their chips again as updated.
// Edits made by shell commands are not seen: only the agents' own file tools report them.

const PREVIEWABLE = /\.(?:md|html?)$/i
const MAX_PATH = 1024
export const MAX_TURN_WRITES = 12

// The list with the new previewable paths added at its end, once each, at most MAX_TURN_WRITES.
export function addTurnWrites(list: readonly string[], paths: readonly string[]): string[] {
  const out = [...list]
  for (const file of paths) {
    if (out.length >= MAX_TURN_WRITES) break
    if (file.length === 0 || file.length > MAX_PATH || !PREVIEWABLE.test(file) || out.includes(file)) continue
    out.push(file)
  }
  return out
}

