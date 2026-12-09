// Who announces a PR when several spaces list it in one check round. Pure and agent-neutral.

export interface RoundSpace {
  id: string
  // The GitHub "org/repo" the space's main folder came from, when known.
  source: string | null
  // Keys of the PRs this space lists, and the ones it owns (an agent of the space made it, or its links name it).
  keys: readonly string[]
  owned: readonly string[]
}

// "pr:github.com/Acme/Widgets#7" -> "acme/widgets".
export function repoOfKey(key: string): string | null {
  const match = /^pr:github\.com\/([^/#]+\/[^/#]+)#\d+$/.exec(key)
  return match?.[1] === undefined ? null : match[1].toLowerCase()
}

// Per PR key, the one space that tells it: an owner, then the main repo's space, then the first in order.
// Among several owners the same two tie-breaks apply.
export function announcers(spaces: readonly RoundSpace[]): Map<string, string> {
  const winners = new Map<string, string>()
  const keys = new Set(spaces.flatMap((one) => one.keys))
  for (const key of keys) {
    const listing = spaces.filter((one) => one.keys.includes(key))
    const owners = listing.filter((one) => one.owned.includes(key))
    const pool = owners.length > 0 ? owners : listing
    const repo = repoOfKey(key)
    const main = repo === null ? undefined : pool.find((one) => one.source?.toLowerCase() === repo)
    const winner = main ?? pool[0]
    if (winner !== undefined) winners.set(key, winner.id)
  }
  return winners
}
