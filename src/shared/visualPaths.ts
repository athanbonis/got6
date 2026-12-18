// Local .html files a reply links to. Same plain shape the chat turns into a page chip: an absolute path with no spaces.
const POSIX = /(?<![\p{L}\p{N}_\\/.:~-])(\/(?:[\w.@+-]+\/)+[\w.@+-]+\.html?)(?![\w.@+-])/giu
const WINDOWS = /(?<![\p{L}\p{N}_\\/.:~-])([A-Za-z]:[\\/](?:[\w.@+-]+[\\/])*[\w.@+-]+\.html?)(?![\w.@+-])/giu
const MAX_PATHS = 3

export function htmlPathsIn(text: string): string[] {
  const found = new Set<string>()
  for (const pattern of [POSIX, WINDOWS]) for (const match of text.matchAll(pattern)) if (match[1] !== undefined) found.add(match[1])
  return [...found].slice(0, MAX_PATHS)
}
