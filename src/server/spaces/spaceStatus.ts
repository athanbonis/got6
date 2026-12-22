import { prKey } from "../../shared/leadPlan.js"
import { foldOld, markPrStates, type PrState } from "../../shared/autoLinks.js"
import { linkInfo } from "../../shared/linkKinds.js"
import type { SpaceLink } from "../../shared/spaceAbout.js"
import type { SpacePr } from "../../shared/types.js"
import type { AutoLink } from "../../shared/autoLinks.js"
import type { EngineSpace } from "../engine/engine.js"
import type { GhRunner } from "../core/gh.js"
import { isStale } from "../prs/prLookup.js"
import { diffPr, eventsNote, type PrSnapshot } from "../prs/prEvents.js"
import { announcers } from "../prs/prRound.js"
import { loginOfOutput, parsePrsResponse, prRefOf, prsGraphqlArgs, type PostedCheck } from "../prs/prGraphql.js"
import { canonicalPrUrl, prWords, statusLine, viewOf, type PrView } from "../prs/prStatus.js"
import type { SpaceHomes } from "./spaceHomes.js"
import type { PrWatchList, WatchEntry } from "./prWatchList.js"

export interface SpaceStatus {
  // Starts the refreshes that are due in the background; never waits, never throws.
  check(spaces: readonly EngineSpace[]): void
  // A PR was just added here: refresh when this space is due.
  soon(space: EngineSpace): void
  // Resolves once no refresh is running.
  idle(): Promise<void>
  // The space's PRs as last looked up, like "#12: open, checks pass"; never asks gh.
  known(space: EngineSpace): string[]
  // All its PRs for the page, folded ones too, closed ones left out; never asks gh.
  prs(space: EngineSpace): SpacePr[]
}

export interface SpaceStatusOptions {
  run: GhRunner
  spaceHomes: Pick<SpaceHomes, "about" | "autoLinks" | "editAutoLinks" | "source">
  isLeadDesk: (workspaceId: string) => boolean
  now?: () => number
  // How long gh stays unasked after it was missing or signed out.
  ttlMs?: number
  // One short note for the lead per space check that saw something happen.
  notify?: (text: string) => void
  // The saved looks; loaded once, saved after a check that changed any.
  snapshots?: { initial: ReadonlyMap<string, PrSnapshot>; save: (all: ReadonlyMap<string, PrSnapshot>) => void }
  everyMs?: number
  // The PRs found merged in a check, as "owner/repo#number" in lower case (also ones merged while Got6 was down).
  onMerged?: (merged: ReadonlySet<string>) => void
  // The comments Got6's agents posted: kept quiet. Without it only bots' are.
  posted?: PostedCheck
  // The same events, for the agent a PR belongs to (the one that made it, pushed it or was tasked with it).
  tellAgent?: (agent: PrAgent, text: string) => void
  // The PRs agents were tasked with or pushed (not in Links); watched too, and their agent is told.
  watch?: Pick<PrWatchList, "of" | "mark">
}

export interface PrAgent {
  paneId: string
  workspaceId: string
  name: string
  space: string
}

const TTL_MS = 2 * 60_000
const SPACE_EVERY_MS = 5 * 60_000
const MAX_PRS_PER_SPACE = 10
const MAX_CACHED = 500
const AGENT_HINT = "Read them with pr_brief; answer on GitHub if they ask you something."
// gh's exit code when it needs a sign-in.
const AUTH_EXIT = 4

// done: when Got6 first saw it merged or closed ("" when the time is not known); null while open or not known.
// agent: the agent the PR belongs to, from its auto link.
export type PrLink = { key: string; url: string; label: string; done: string | null; agent: { paneId: string; name: string } | null }

export const noSpaceStatus: SpaceStatus = { check: () => undefined, soon: () => undefined, idle: () => Promise.resolve(), known: () => [], prs: () => [] }

// The watch list's PRs first (newest first), then the newest auto PRs (shown, then More), then the owner's; each PR once,
// so the watch list's agent wins; at most 10. Past the cap the oldest merged or
// closed PRs drop out first. A merged or closed PR already folded into More is not watched. stateOf: the last look.
export function prLinksOf(owner: readonly SpaceLink[], shown: readonly AutoLink[], more: readonly AutoLink[] = [], stateOf: (key: string) => PrState | undefined = () => undefined, watched: readonly WatchEntry[] = [], max = MAX_PRS_PER_SPACE): PrLink[] {
  const found: PrLink[] = []
  const auto = [...[...shown].reverse(), ...[...more].reverse().filter((link) => link.doneAt === undefined)]
  const all: { url: string; source: { paneId: string; agentName: string } | null; doneAt: string | undefined }[] = [...[...watched].reverse().map((entry) => ({ url: entry.url, source: entry, doneAt: entry.doneAt })), ...auto.map((link) => ({ url: link.url, source: link.auto, doneAt: link.doneAt })), ...owner.map((link) => ({ url: link.url, source: null, doneAt: undefined }))]
  for (const { url: raw, source, doneAt } of all) {
    const url = canonicalPrUrl(raw)
    const info = url === null ? null : linkInfo(url)
    if (url === null || info === null || info.key === null || found.some((pr) => pr.key === info.key)) continue
    const state = stateOf(info.key)
    const done = doneAt ?? (state === "merged" || state === "closed" ? "" : null)
    found.push({ key: info.key, url, label: info.short, done, agent: source === null ? null : { paneId: source.paneId, name: source.agentName } })
  }
  return capWatched(found, max)
}

// How the page shows a PR; null for a closed one.
export function pagePr(pr: Pick<PrLink, "label" | "url">, seen: PrSnapshot | undefined): SpacePr | null {
  if (seen?.state === "closed") return null
  const state = seen === undefined ? "unknown" : seen.state === "merged" ? "merged" : seen.draft ? "draft" : seen.review === "APPROVED" ? "approved" : "review"
  return { label: pr.label, url: pr.url, ...(seen?.title === undefined ? {} : { title: seen.title }), state }
}

// The first `max` in order, but open PRs before merged or closed ones, and among those the most recently done first.
export function capWatched(found: readonly PrLink[], max: number): PrLink[] {
  if (found.length <= max) return [...found]
  const open = found.filter((pr) => pr.done === null)
  const done = found.filter((pr) => pr.done !== null).sort((a, b) => (b.done ?? "").localeCompare(a.done ?? ""))
  const keep = new Set([...open, ...done].slice(0, max))
  return found.filter((pr) => keep.has(pr))
}

// Keeps the topic current from PR states, through the space's own write queue; the old topic goes into history.
export function createSpaceStatus(options: SpaceStatusOptions): SpaceStatus {
  const { run, spaceHomes, isLeadDesk } = options
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? TTL_MS
  const everyMs = options.everyMs ?? SPACE_EVERY_MS
  const lastRefresh = new Map<string, number>()
  // The last look at each PR; kept on disk when a store is given, so a restart still tells what changed while down.
  const snapshots = new Map<string, PrSnapshot>(options.snapshots?.initial ?? [])
  const views = new Map<string, PrView>()
  const inFlight = new Set<Promise<void>>()
  let unavailableAt: number | undefined
  // The gh user, asked once; if gh cannot say, everything is announced as before and it is asked again next time.
  let me: string | null = null
  const ownLogin = async (): Promise<string | null> => {
    if (me === null) {
      const result = await run(["api", "user", "--jq", ".login"]).catch(() => undefined)
      me = result === undefined || result.code !== 0 ? null : loginOfOutput(result.stdout)
    }
    return me
  }

  // One gh call for all of the space's PRs. A PR GitHub could not give keeps what was known.
  const lookUp = async (prs: readonly PrLink[]): Promise<(PrSnapshot | undefined)[]> => {
    const refs = prs.map((pr) => prRefOf(pr.url))
    const asked = prs.flatMap((pr, n) => {
      const ref = refs[n]
      return ref === null || ref === undefined ? [] : [{ n, ref }]
    })
    if (asked.length === 0 || !isStale(unavailableAt, now(), ttlMs)) return prs.map((pr) => snapshots.get(pr.key))
    const at = now()
    // The gh user's own reviews are not events (see diffPr); comments go by what Got6 posted.
    await ownLogin()
    const result = await run(prsGraphqlArgs(asked.map((item) => item.ref)))
    if (result.missing || result.code === AUTH_EXIT) {
      unavailableAt = at
      return prs.map((pr) => snapshots.get(pr.key))
    }
    // Partial errors still carry the PRs that did resolve, so stdout is read whatever the exit code.
    const found = parsePrsResponse(result.stdout, asked.length, options.posted)
    const answers: (PrSnapshot | undefined)[] = prs.map(() => undefined)
    asked.forEach((item, k) => {
      answers[item.n] = found?.[k] ?? undefined
    })
    return answers.map((snapshot, n) => snapshot ?? snapshots.get(prs[n]?.key ?? ""))
  }

  const prsOf = (space: EngineSpace): PrLink[] => {
    const auto = spaceHomes.autoLinks(space)
    return prLinksOf(spaceHomes.about(space).links, auto.shown, auto.more, (key) => snapshots.get(key)?.state, options.watch?.of(space.id))
  }

  // tells: the PR keys this space may announce this round; the rest are saved silently (another space tells them).
  const refresh = async (space: EngineSpace, tells: ReadonlySet<string>): Promise<void> => {
    const prs = prsOf(space)
    const before = new Map(prs.map((pr) => [pr.key, snapshots.get(pr.key)]))
    const current = await lookUp(prs)
    const known = prs.flatMap((pr, n) => {
      const snapshot = current[n]
      return snapshot === undefined ? [] : [{ pr, snapshot, view: viewOf(snapshot) }]
    })
    if (snapshots.size >= MAX_CACHED) snapshots.clear()
    if (views.size >= MAX_CACHED) views.clear()
    let changed = false
    for (const item of known) {
      if (JSON.stringify(snapshots.get(item.pr.key)) !== JSON.stringify(item.snapshot)) changed = true
      snapshots.set(item.pr.key, item.snapshot)
      views.set(item.pr.url, item.view)
    }
    if (changed) options.snapshots?.save(snapshots)
    const told = known.map((item) => ({ label: item.pr.label, agent: item.pr.agent, events: tells.has(item.pr.key) ? diffPr(before.get(item.pr.key), item.snapshot, me) : [] }))
    const note = eventsNote(space.label, told)
    if (note !== "") options.notify?.(note)
    // Each agent gets its own PRs' events, in one note.
    const agents = new Map(told.flatMap((item) => (item.agent === null || item.events.length === 0 ? [] : [[item.agent.paneId, item.agent.name] as const])))
    for (const [paneId, name] of agents) {
      const mine = eventsNote(space.label, told.filter((item) => item.agent?.paneId === paneId))
      if (mine !== "") options.tellAgent?.({ paneId, workspaceId: space.id, name, space: space.label }, `${mine}\n${AGENT_HINT}`)
    }
    const merged = new Set(
      known.flatMap((item) => {
        const ref = item.snapshot.state === "merged" ? prRefOf(item.pr.url) : null
        return ref === null ? [] : [prKey(`${ref.owner}/${ref.repo}`, ref.number)]
      }),
    )
    if (merged.size > 0) options.onMerged?.(merged)
    const states = new Map<string, PrState>(known.map((item) => [item.pr.key, item.view.state]))
    options.watch?.mark(space.id, new Map(known.map((item) => [item.pr.key, item.view.state === "open" ? "open" : "done"] as const)), new Date(now()).toISOString())
    await spaceHomes.editAutoLinks(space, (cur) => {
      const auto = foldOld(markPrStates(cur.auto, states, now()), now())
      // Nothing known: the topic stays as it is.
      return known.length === 0 ? { auto } : { auto, topic: statusLine(known.map((item) => ({ label: item.pr.label, view: item.view }))) }
    })
  }

  const due = (space: EngineSpace): boolean => {
    if (isLeadDesk(space.id)) return false
    const key = `${space.id}\n${space.label}`
    if (!isStale(lastRefresh.get(key), now(), everyMs)) return false
    const auto = spaceHomes.autoLinks(space)
    const owner = spaceHomes.about(space).links
    if (auto.shown.length === 0 && auto.more.length === 0 && (options.watch?.of(space.id).length ?? 0) === 0 && !owner.some((link) => linkInfo(link.url)?.kind === "pr")) return false
    lastRefresh.set(key, now())
    return true
  }

  const start = (space: EngineSpace, tells: ReadonlySet<string> = new Set(prsOf(space).map((pr) => pr.key))): void => {
    const work = refresh(space, tells).catch(() => undefined)
    inFlight.add(work)
    void work.then(() => inFlight.delete(work))
  }

  return {
    check(spaces) {
      try {
        // One round: each PR is told by one space only. Everything a space lists is its own (an agent made it or its links name it).
        const dueNow = spaces.filter(due)
        const lists = dueNow.map((space) => ({ space, keys: prsOf(space).map((pr) => pr.key) }))
        const winners = announcers(lists.map((one) => ({ id: one.space.id, source: spaceHomes.source(one.space), keys: one.keys, owned: one.keys })))
        for (const one of lists) start(one.space, new Set(one.keys.filter((key) => winners.get(key) === one.space.id)))
        if (lastRefresh.size > MAX_CACHED) lastRefresh.clear()
      } catch {
        // The poll must never fail because of the status line.
      }
    },
    known(space) {
      try {
        return prsOf(space).flatMap((pr) => {
          const view = views.get(pr.url)
          return view === undefined ? [] : [`${pr.label}: ${prWords(view)}`]
        })
      } catch {
        return []
      }
    },
    prs(space) {
      try {
        const auto = spaceHomes.autoLinks(space)
        // Those folded into More count too: a project stays "all merged" after a week.
        const more = auto.more.map(({ doneAt: _done, ...link }) => link)
        const all = prLinksOf(spaceHomes.about(space).links, auto.shown, more, undefined, options.watch?.of(space.id), Number.POSITIVE_INFINITY)
        return all.flatMap((pr) => pagePr(pr, snapshots.get(pr.key)) ?? [])
      } catch {
        return []
      }
    },
    soon(space) {
      try {
        if (due(space)) start(space)
      } catch {
        // Same as check.
      }
    },
    async idle() {
      while (inFlight.size > 0) await Promise.all([...inFlight])
    },
  }
}
