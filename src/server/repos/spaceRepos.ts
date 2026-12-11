import { repoKeyOf } from "../../shared/autoLinks.js"
import { isRemotePath } from "../core/folders.js"
import type { EngineSpace } from "../engine/engine.js"
import type { SpaceHomes } from "../spaces/spaceHomes.js"

export type ReposOf = (space: EngineSpace) => Promise<string[] | null>

// The GitHub repos a space uses, "owner/name" in lowercase: its main repo (clone source or the folder's origin) plus each
// extra repo. null when there is no known main repo, or an extra repo's origin cannot be read (so nothing is judged).
export function createReposOf(spaceHomes: Pick<SpaceHomes, "get" | "source" | "extraRepos">, remoteOf: (folder: string) => Promise<string | null>): ReposOf {
  const originOf = async (folder: string): Promise<string | null> => {
    if (isRemotePath(folder)) return null
    const remote = await remoteOf(folder).catch(() => null)
    return remote === null ? null : repoKeyOf(remote)
  }
  return async (space) => {
    const home = spaceHomes.get(space)
    const source = spaceHomes.source(space)
    const found = new Set<string>()
    const sourceKey = source === null ? null : repoKeyOf(source)
    if (sourceKey !== null) found.add(sourceKey)
    const homeKey = home === null ? null : await originOf(home)
    if (homeKey !== null) found.add(homeKey)
    if (found.size === 0) return null
    for (const folder of spaceHomes.extraRepos(space)) {
      const key = await originOf(folder)
      if (key === null) return null
      found.add(key)
    }
    return [...found]
  }
}
