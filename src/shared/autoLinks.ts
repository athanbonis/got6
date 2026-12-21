import { isRecord } from "./guards.js"
import { linkInfo, linkKey } from "./linkKinds.js"
import type { MadeLink } from "./replyLinks.js"
import { parseRepoSpec, remoteRepoSpec } from "./repoSpec.js"
import { checkLinkUrl, MAX_LINK_LABEL, type SpaceLink } from "./spaceAbout.js"

// The reply an auto link came from.
export interface AutoSource {
  paneId: string
  agentName: string
  messageId: string
  // ISO time it was added.
  at: string
}

export interface AutoLink extends SpaceLink {
  auto: AutoSource
  // ISO time Got6 first saw this PR merged or closed.
  doneAt?: string
}

// Links Got6 adds from agents' replies, apart from the owner's own.
export interface AutoLinkState {
  shown: AutoLink[]
  more: AutoLink[]
  // Keys the owner removed; never added again.
  removed: string[]
}

export const MAX_AUTO_LINKS = 8
export const MAX_MORE_LINKS = 30
export const MAX_REMOVED_KEYS = 200
export const MAX_ADDED_PER_REPLY = 3
export const MORE_KEEP_MS = 30 * 24 * 60 * 60_000
export const DONE_FOLD_MS = 7 * 24 * 60 * 60_000
export const EMPTY_AUTO_LINKS: AutoLinkState = { shown: [], more: [], removed: [] }
const MAX_FIELD = 200
const MAX_KEY = 300

function text(value: unknown): string | null {
  return typeof value === "string" && value.length <= MAX_FIELD ? value : null
}

function isoTime(value: unknown): string | null {
  const at = text(value)
  return at !== null && Number.isFinite(Date.parse(at)) ? at : null
}

// A stored auto link that still passes every check; null drops it.
export function toAutoLink(value: unknown): AutoLink | null {
  if (!isRecord(value) || !isRecord(value.auto)) return null
  const label = text(value.label)
  const url = typeof value.url === "string" ? checkLinkUrl(value.url) : null
  if (label === null || label.trim() === "" || label.length > MAX_LINK_LABEL || url === null || linkKey(url) === null) return null
  const paneId = text(value.auto.paneId)
  const agentName = text(value.auto.agentName)
  const messageId = text(value.auto.messageId)
  const at = isoTime(value.auto.at)
  if (paneId === null || agentName === null || messageId === null || at === null) return null
  const doneAt = isoTime(value.doneAt)
  return { label, url, auto: { paneId, agentName, messageId, at }, ...(doneAt === null ? {} : { doneAt }) }
}

export function parseAutoLinks(shown: unknown, more: unknown, removed: unknown): AutoLinkState {
  const list = (value: unknown, max: number): AutoLink[] => (Array.isArray(value) ? value.flatMap((item) => toAutoLink(item) ?? []).slice(-max) : [])
  const keys = Array.isArray(removed) ? removed.filter((key): key is string => typeof key === "string" && key.length <= MAX_KEY).slice(-MAX_REMOVED_KEYS) : []
  return { shown: list(shown, MAX_AUTO_LINKS), more: list(more, MAX_MORE_LINKS), removed: keys }
}

export function keyOf(link: SpaceLink): string {
  return linkKey(link.url) ?? link.url
}

function keysOf(links: readonly SpaceLink[]): Set<string> {
  return new Set(links.map(keyOf))
}

function remember(removed: readonly string[], keys: Iterable<string>): string[] {
  const next = [...removed]
  for (const key of keys) if (!next.includes(key)) next.push(key)
  return next.slice(-MAX_REMOVED_KEYS)
}

// Newest last in More; past the cap the oldest drop off.
function intoMore(more: readonly AutoLink[], moved: readonly AutoLink[]): AutoLink[] {
  return [...more, ...moved].slice(-MAX_MORE_LINKS)
}

export interface AddResult {
  state: AutoLinkState
  added: AutoLink[]
}

// Adds a reply's made links: new keys only, at most 3, never commits (owner, 2026-12-01).
export function addMadeLinks(state: AutoLinkState, owner: readonly SpaceLink[], made: readonly MadeLink[], source: AutoSource): AddResult {
  const known = new Set([...keysOf(owner), ...keysOf(state.shown), ...keysOf(state.more), ...state.removed])
  const added: AutoLink[] = []
  for (const link of made) {
    if (added.length >= MAX_ADDED_PER_REPLY) break
    if (known.has(link.key) || link.kind === "commit") continue
    known.add(link.key)
    added.push({ label: link.label, url: link.url, auto: source })
  }
  if (added.length === 0) return { state, added }
  const shown = [...state.shown, ...added]
  const overflow = shown.slice(0, Math.max(0, shown.length - MAX_AUTO_LINKS))
  return { state: { ...state, shown: shown.slice(overflow.length), more: intoMore(state.more, overflow) }, added }
}

// "owner/name" in lowercase for a repo given as owner/name or a GitHub URL (https or ssh); null when it is neither.
export function repoKeyOf(input: string): string | null {
  const spec = parseRepoSpec(input) ?? remoteRepoSpec(input)
  return spec === null ? null : `${spec.org}/${spec.repo}`.toLowerCase()
}

// A PR link of a repo outside the space's repos. No known repos: nothing is outside. Issue and other links are never judged.
function isOtherRepoPr(url: string, repos: ReadonlySet<string>): boolean {
  if (repos.size === 0) return false
  const info = linkInfo(url)
  return info !== null && info.kind === "pr" && info.repo !== "" && !repos.has(info.repo)
}

function repoSet(repos: readonly string[]): Set<string> {
  return new Set(repos.flatMap((repo) => repoKeyOf(repo) ?? []))
}

// Keeps the made links a space may get: PR links only for the space's own repos (owner/name or URL, any case).
export function madeForRepos(made: readonly MadeLink[], repos: readonly string[]): MadeLink[] {
  const known = repoSet(repos)
  return made.filter((link) => !isOtherRepoPr(link.url, known))
}

// Drops the two stray auto PR links one reply added (one-time cleanup), shown and in More; owner links and every other auto link stay.
export const STRAY_MESSAGE_ID = "87754a2c-2cf4-4beb-a74e-8223949000d5"
const STRAY_PRS = ["/pull/189", "/pull/14270"]

export function withoutStrayPrs(state: AutoLinkState): AutoLinkState {
  const keep = (link: AutoLink): boolean => !(link.auto.messageId === STRAY_MESSAGE_ID && STRAY_PRS.some((tail) => link.url.endsWith(tail)))
  return { ...state, shown: state.shown.filter(keep), more: state.more.filter(keep) }
}

// Drops commit links Got6 added, shown and in More; the removed keys stay as they are (no tombstones).
export function withoutCommitLinks(state: AutoLinkState): AutoLinkState {
  const keep = (link: AutoLink): boolean => linkInfo(link.url)?.kind !== "commit"
  return { ...state, shown: state.shown.filter(keep), more: state.more.filter(keep) }
}

// Merged or closed PRs seen over 7 days ago fold into More; More keeps 30 days.
export function foldOld(state: AutoLinkState, now: number): AutoLinkState {
  const old = (link: AutoLink): boolean => link.doneAt !== undefined && now - Date.parse(link.doneAt) >= DONE_FOLD_MS
  const folded = state.shown.filter(old)
  const more = intoMore(state.more, folded).filter((link) => now - Date.parse(link.auto.at) < MORE_KEEP_MS)
  if (folded.length === 0 && more.length === state.more.length) return state
  return { ...state, shown: state.shown.filter((link) => !old(link)), more }
}

export type PrState = "open" | "merged" | "closed"

// Notes when each auto PR was first seen merged or closed; a reopened PR loses it.
export function markPrStates(state: AutoLinkState, states: ReadonlyMap<string, PrState>, now: number): AutoLinkState {
  const mark = (link: AutoLink): AutoLink => {
    const known = states.get(keyOf(link))
    if (known === undefined) return link
    if (known === "open") {
      const { doneAt: _done, ...rest } = link
      return rest
    }
    return link.doneAt === undefined ? { ...link, doneAt: new Date(now).toISOString() } : link
  }
  return { ...state, shown: state.shown.map(mark), more: state.more.map(mark) }
}

export interface OwnerEdit {
  // Auto link ids the page showed, and those it kept.
  seen: readonly string[]
  kept: readonly string[]
}

// The owner's save: auto links it saw and dropped are gone for good, as are owner links it removed.
// Auto links it never saw stay; one the owner now has as its own link leaves the auto list.
export function ownerSaved(state: AutoLinkState, before: readonly SpaceLink[], after: readonly SpaceLink[], edit: OwnerEdit): AutoLinkState {
  const kept = new Set(edit.kept)
  const ownerNow = keysOf(after)
  const dropped = edit.seen.filter((key) => !kept.has(key) && [...state.shown, ...state.more].some((link) => keyOf(link) === key))
  const ownerGone = [...keysOf(before)].filter((key) => !ownerNow.has(key))
  const gone = new Set([...dropped, ...ownerGone])
  const stays = (link: AutoLink): boolean => !gone.has(keyOf(link)) && !ownerNow.has(keyOf(link))
  return { shown: state.shown.filter(stays), more: state.more.filter(stays), removed: remember(state.removed, [...dropped, ...ownerGone]) }
}

export function sameAutoLinks(a: AutoLinkState, b: AutoLinkState): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// How the page sees an auto link.
export interface AutoLinkView extends SpaceLink {
  id: string
  by: string
  paneId: string
  messageId: string
  at: string
}

export function autoLinkView(link: AutoLink): AutoLinkView {
  return { id: keyOf(link), label: link.label, url: link.url, by: link.auto.agentName, paneId: link.auto.paneId, messageId: link.auto.messageId, at: link.auto.at }
}

export interface ClaimResult {
  state: AutoLinkState
  added: AutoLink[]
  // Links already there that now belong to this agent.
  moved: AutoLink[]
}

// PR links an agent was tasked with or pushed: a new one is added like a made link; one already among the auto links
// moves to this agent when `move` says so. The owner's own links and removed keys stay as they are. Null: no change.
export function claimPrLinks(state: AutoLinkState, owner: readonly SpaceLink[], made: readonly MadeLink[], source: AutoSource, move: (link: AutoLink) => boolean): ClaimResult | null {
  const prs = made.filter((link) => link.kind === "pr")
  const keys = new Set(prs.map((link) => link.key))
  const moved: AutoLink[] = []
  const claim = (link: AutoLink): AutoLink => {
    if (!keys.has(keyOf(link)) || link.auto.paneId === source.paneId || !move(link)) return link
    const next = { ...link, auto: source }
    moved.push(next)
    return next
  }
  const claimed: AutoLinkState = { ...state, shown: state.shown.map(claim), more: state.more.map(claim) }
  const { state: after, added } = addMadeLinks(claimed, owner, prs, source)
  return added.length === 0 && moved.length === 0 ? null : { state: after, added, moved }
}
