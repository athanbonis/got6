import { useEffect, useMemo, useState } from "react"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { indexFor, type IndexSource } from "./autocompleteIndex.js"
import { filterLinks, hashQuery, linkItems, type LinkItem } from "./autocompleteLinks.js"
import { caretWord, ghostFor, type Ghost } from "./autocompleteSuggest.js"
import { fetchRepoNames } from "./repoNamesApi.js"

// What the chat box needs to know about its space; the same box serves the lead's chat and space chats.
export interface AutocompleteSource {
  space: Space
  messages: readonly Message[]
}

export interface Picker {
  items: LinkItem[]
  // Where the "#" and what follows it start and end.
  from: number
  to: number
}

const NO_NAMES: readonly string[] = []
const REFRESH_MS = 60_000

function messageText(message: Message): string {
  return message.kind === "blocked" ? "" : message.text
}

// Names from the space's attached repos: fetched once the switch is on, again when the window returns after a minute.
function useRepoFiles(spaceId: string, enabled: boolean, hasRepos: boolean): readonly string[] {
  const [files, setFiles] = useState<{ key: string; names: readonly string[] } | null>(null)
  useEffect(() => {
    if (!enabled || !hasRepos) return
    let live = true
    let at = 0
    const load = (): void => {
      at = Date.now()
      void fetchRepoNames(spaceId).then((result) => {
        if (!live || result === null) return
        setFiles((current) => (current?.key === result.key ? current : { key: result.key, names: [...new Set(result.names.map((entry) => entry.name))] }))
      })
    }
    const onVisible = (): void => {
      if (document.visibilityState === "visible" && Date.now() - at > REFRESH_MS) load()
    }
    load()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      live = false
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [spaceId, enabled, hasRepos])
  return files?.names ?? NO_NAMES
}

export interface ChatAutocomplete {
  ghost: Ghost | null
  picker: Picker | null
  hide: () => void
  used: (name: string) => void
}

// Grey text and the "#" list for what is typed. Nothing is computed while an @, / or emoji list is open or the box has a selection.
export function useChatAutocomplete(args: {
  spaceId: string
  source: AutocompleteSource | undefined
  agents: readonly Agent[]
  enabled: boolean
  text: string
  selection: { start: number; end: number }
  otherListOpen: boolean
}): ChatAutocomplete {
  const { spaceId, source, agents, enabled, text, selection, otherListOpen } = args
  const active = source !== undefined && enabled
  const index = useMemo(() => indexFor(spaceId), [spaceId])
  const repoFiles = useRepoFiles(spaceId, enabled && source !== undefined, (source?.space.attachedRepos?.length ?? 0) > 0 || (source?.space.homeFolder ?? null) !== null)
  const agentList = agents.map((agent) => agent.name).join("\n")
  const [version, setVersion] = useState(0)
  const links = useMemo(() => (source === undefined ? [] : [...source.space.links, ...(source.space.autoLinks ?? []), ...(source.space.moreLinks ?? [])]), [source])

  useMemo(() => {
    if (!active || source === undefined) return
    const built: IndexSource = {
      spaceName: source.space.label,
      agentNames: agentList === "" ? NO_NAMES : agentList.split("\n"),
      repoNames: (source.space.attachedRepos ?? []).map((repo) => repo.name),
      repoFiles,
      tickets: [],
      messages: source.messages.map((message) => ({ id: message.id, text: messageText(message) })),
    }
    index.sync(built)
  }, [active, source, agentList, repoFiles, index])

  const word = useMemo(() => (active && !otherListOpen ? caretWord(text, selection.start, selection.end) : null), [active, otherListOpen, text, selection.start, selection.end])
  const [hidden, setHidden] = useState<number | null>(null)
  useEffect(() => {
    if (hidden !== null && word?.start !== hidden) setHidden(null)
  }, [hidden, word?.start])

  const found = useMemo(() => {
    if (word === null) return null
    return ghostFor(text, selection.start, selection.end, index)
    // version: a used name changes ranking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word, text, selection.start, selection.end, index, version])

  const query = enabled ? hashQuery(word) : null
  const picker = useMemo((): Picker | null => {
    if (query === null || word === null || source === undefined) return null
    const items = filterLinks(linkItems(links, source.messages.map(messageText)), query)
    return items.length === 0 ? null : { items, from: word.start, to: word.end }
  }, [query, word, source, links])

  const shown = found !== null && word?.start !== hidden ? found : null
  return {
    ghost: enabled ? shown : null,
    picker: picker !== null && picker.from !== hidden ? picker : null,
    hide: () => word !== null && setHidden(word.start),
    used: (name) => {
      index.used(name)
      setVersion((current) => current + 1)
    },
  }
}
