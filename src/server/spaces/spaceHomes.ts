import { mkdir } from "node:fs/promises"
import path from "node:path"
import { checkEmoji } from "../../shared/emoji.js"
import { isRecord } from "../../shared/guards.js"
import { checkSpaceAbout, cleanStatus, EMPTY_ABOUT, MAX_TOPIC, isEmptyAbout, type SpaceAbout, type SpaceLink } from "../../shared/spaceAbout.js"
import { autoLinkView, EMPTY_AUTO_LINKS, ownerSaved, parseAutoLinks, sameAutoLinks, withoutCommitLinks, withoutStrayPrs, type AutoLinkState, type OwnerEdit } from "../../shared/autoLinks.js"
import { ownerTopic, parseTopicHistory, pushVersion, type TopicAuthor, type TopicVersion } from "../../shared/topicHistory.js"
import { checkSetupCommand } from "../../shared/worktreeSetup.js"
import { DEFAULT_PERMISSION_MODE, isPermissionMode, type PermissionMode } from "../../shared/permissionMode.js"
import { checkExtraRepoPath, checkExtraRepos } from "../../shared/extraRepos.js"
import { parseFinish } from "../../shared/projectFinish.js"
import type { Space, SpaceFinish } from "../../shared/types.js"
import { describeFolder, isDirectory, isInsideRoot, isRemotePath, lastSegment, readOptional, writeAtomically, type FolderInfo } from "../core/folders.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import { detectWorkflow, type Workflow } from "./workflowPack.js"
import { isSpaceFolderPath } from "./folderSpaces.js"
import { parseSpaceLimits, type SpaceLimits } from "../extensions/integrationGrants.js"
import { checkSpendOverride } from "../../shared/spendOverride.js"
import { parseRepoSpec, remoteRepoSpec } from "../../shared/repoSpec.js"
import { parseRoleModels, withRoleChoice, type Role, type RoleModels } from "../../shared/roleModels.js"
import { readOriginUrl } from "../prs/agentPrs.js"

// An entry counts only while the label still matches, so a reused id never inherits it.
export interface SpaceHomes {
  get(space: EngineSpace): string | null
  // created: a space Got6 just made, so new-space defaults apply (the lead may message agents there).
  // untrusted: its folder is a clone, so its repo's agent settings start untrusted; never makes a space trusted.
  // source: the GitHub "org/repo" Got6 cloned the folder from; kept only while the folder stays the same.
  // outside: the folder is outside the managed root, approved by the owner (approved-folders.json); kept while the folder stays the same.
  set(space: EngineSpace, folder: string, created?: boolean, untrusted?: boolean, source?: string | null, outside?: boolean): Promise<void>
  // True for a space on an approved folder outside the managed root.
  outside(space: EngineSpace): boolean
  // The recorded clone source; null for older spaces and folders Got6 did not clone. Never the folder's remote.
  source(space: EngineSpace): string | null
  // Keeps the folder across a rename; space.label is the old label.
  relabel(space: EngineSpace, label: string): Promise<void>
  remove(workspaceId: string): Promise<void>
  about(space: EngineSpace): SpaceAbout
  // owner: the auto link ids the owner's page saw and kept; without it every auto link stays.
  setAbout(space: EngineSpace, about: SpaceAbout, owner?: OwnerEdit): Promise<void>
  // The topic and links for a new agent's first prompt: the owner's newest topic, never Got6's status text.
  promptAbout(space: EngineSpace): SpaceAbout
  // Who wrote the topic and when, and its earlier versions, newest first.
  topicInfo(space: EngineSpace): TopicInfo
  // Puts back an earlier version; the current one goes into history. False when there is no such version.
  restoreTopic(space: EngineSpace, index: number): Promise<boolean>
  // Links Got6 added from agents' replies.
  autoLinks(space: EngineSpace): AutoLinkState
  // Runs edit on the stored entry inside the write queue, so it sees every earlier write. null or no change: nothing is written.
  editAutoLinks(space: EngineSpace, edit: (current: AutoView) => AutoEdit | null): Promise<void>
  // "" when none.
  emoji(space: EngineSpace): string
  setEmoji(space: EngineSpace, emoji: string): Promise<void>
  // The command run once in each new agent worktree; "" when none.
  setupCommand(space: EngineSpace): string
  setSetupCommand(space: EngineSpace, command: string): Promise<void>
  // Auto when unset.
  permissionMode(space: EngineSpace): PermissionMode
  setPermissionMode(space: EngineSpace, mode: PermissionMode): Promise<void>
  // "Don't ask again" rules saved from an Allow card; the agent's adapter decides which it uses.
  allowRules(space: EngineSpace): string[]
  addAllowRule(space: EngineSpace, rule: string): Promise<void>
  removeAllowRule(space: EngineSpace, rule: string): Promise<void>
  // Once only: every stored Ask or Edits mode goes to Auto; the spaces changed. Later choices are kept.
  modesToAuto(): Promise<EngineSpace[]>
  // Once only: drops the commit links Got6 added (also from More); how many went. The owner's own links stay.
  dropAutoCommits(): Promise<number>
  // Once only: drops two stray auto PR links (see withoutStrayPrs); how many went. Owner links stay.
  dropStrayPrs(): Promise<number>
  // Other local repos its agents get a worktree in; empty when none.
  extraRepos(space: EngineSpace): string[]
  setExtraRepos(space: EngineSpace, repos: readonly string[]): Promise<void>
  // Start limits an integration set (an extension action), for every agent started or resumed here; null when none.
  limits(space: EngineSpace): SpaceLimits | null
  setLimits(space: EngineSpace, limits: SpaceLimits | null): Promise<void>
  // The space's own daily token limit for the spending warning; null uses the global one.
  spendLimit(space: EngineSpace): number | null
  setSpendLimit(space: EngineSpace, tokens: number | null): Promise<void>
  // The owner's last "Finished" or "Keep" in the shell view; null when neither.
  finish(space: EngineSpace): SpaceFinish | null
  setFinish(space: EngineSpace, finish: SpaceFinish | null): Promise<void>
  // The space's daily spend caps in tokens, per agent and for the whole space: an agent at one is paused. null is off.
  spendCap(space: EngineSpace): { agent: number | null; space: number | null }
  setSpendCap(space: EngineSpace, cap: { agent: number | null; space: number | null }): Promise<void>
  // New agents start in the repo's main checkout and make their worktree before their first edit; off when unset.
  startInMain(space: EngineSpace): boolean
  setStartInMain(space: EngineSpace, on: boolean): Promise<void>
  // "Let the lead message agents here": the lead may send to auto-mode agents in this space.
  // On when unset (owner, 2026-12-01); a stored false is the space's opt-out.
  leadMessages(space: EngineSpace): boolean
  setLeadMessages(space: EngineSpace, on: boolean): Promise<void>
  // The model and effort the owner picked per role; empty when none. A role with nothing set uses the kind's default.
  roleModels(space: EngineSpace): RoleModels
  // Every space's role choices, for the move to presets (presets/presetStore.ts); kept here unchanged.
  allRoleModels(): { id: string; label: string; roles: RoleModels }[]
  // One role's choice, on the stored entry inside the write queue; null clears that field.
  setRoleChoice(space: EngineSpace, role: Role, choice: { model: string | null; effort: string | null }): Promise<void>
  // Hand over to a fresh session at 85% context; on when unset.
  autoHandover(space: EngineSpace): boolean
  setAutoHandover(space: EngineSpace, on: boolean): Promise<void>
  // "Trust this repo's agent settings": on when unset, so existing spaces and folders the owner adds stay as they were.
  // Off: agents here start without the repo's own settings and MCP servers (repoTrust.ts).
  trusted(space: EngineSpace): boolean
  setTrusted(space: EngineSpace, on: boolean): Promise<void>
  // The workflow pack (the owner's sub-agent and screenshot rules for agents, and the screenshot gate). Off when unset.
  // A new space whose folder has .superpowers/sdd or .superpowers/design/reports starts with it on; the owner's choice wins.
  workflow(space: EngineSpace): Workflow
  workflowSource(space: EngineSpace): "set" | "detected" | "default"
  setWorkflow(space: EngineSpace, value: Workflow): Promise<void>
  // Once only: spaces with no setting whose home, extra repos or more folders have a .superpowers folder go to "owner";
  // the spaces changed. Later starts change nothing.
  // others: spaces Got6 knows that may have no entry yet.
  seedWorkflow(has: (folder: string) => Promise<boolean>, moreFolders?: (space: EngineSpace) => readonly string[], others?: readonly EngineSpace[]): Promise<EngineSpace[]>
  // True when any space has it on: only then does setup add the worktree hooks.
  anyStartInMain(): boolean
}

export interface AutoView {
  links: SpaceLink[]
  auto: AutoLinkState
  topic: string
}

export interface AutoEdit {
  auto?: AutoLinkState
  // Status text for the topic. Written only when it differs from what Got6 wrote last, so a restored topic stays
  // until the status changes; the topic it replaces goes into history.
  topic?: string
}

export interface TopicInfo {
  by: TopicAuthor
  // null when not known (written before history was kept).
  at: string | null
  history: TopicVersion[]
}

// path is null for a space the app knows only a topic, links or an emoji for. mode is stored only when not the default, main only when on.
type Entry = { workspaceId: string; label: string; path: string | null; topic?: string; links?: SpaceAbout["links"]; emoji?: string; setup?: string; mode?: PermissionMode; allowRules?: string[]; repos?: string[]; limits?: SpaceLimits; spend?: number; cap?: { agent?: number; space?: number }; main?: true; lead?: boolean; handover?: false; untrusted?: true; outside?: true; source?: string; autoLinks?: AutoLinkState["shown"]; moreLinks?: AutoLinkState["more"]; linksRemoved?: string[]; topicBy?: { by: TopicAuthor; at: string }; topicHistory?: TopicVersion[]; autoText?: string; workflow?: Workflow; workflowSet?: true; roles?: RoleModels; finish?: SpaceFinish }
type FolderAgent = { workspaceId: string; cwd: string }
// github: "org/repo" when the folder's origin is a GitHub remote.
type HomeInfo = { exists: boolean; label: string; isRepo: boolean; github?: string }

export const MAX_SPACE_HOMES = 200
const SPACES_FILE = "spaces.json"
const INFO_TTL_MS = 5000
const MAX_CACHED_INFO = 100

function toEntry(value: unknown): Entry | null {
  if (!isRecord(value) || typeof value.workspaceId !== "string" || typeof value.label !== "string") return null
  if (value.path !== null && typeof value.path !== "string") return null
  const emoji = checkEmoji(value.emoji ?? "")
  const setup = typeof value.setup === "string" ? (checkSetupCommand(value.setup) ?? "") : ""
  const mode = isPermissionMode(value.mode) ? value.mode : DEFAULT_PERMISSION_MODE
  // Only resolved local paths are stored; a hand-edited org/repo or bad path drops the list.
  const checkedRepos = checkExtraRepos({ repos: value.repos ?? [] })
  const repos = checkedRepos.ok && checkedRepos.repos.every((repo) => checkExtraRepoPath(repo) !== null) ? checkedRepos : { ok: false as const }
  const allowRules = Array.isArray(value.allowRules) ? value.allowRules.filter(isAllowRuleText) : []
  const base = withCap(withAllowRules(withTrusted(withAutoHandover(withLead(withSpend(withLimits(withMain(withRepos(withMode(withSetup(withEmoji({ workspaceId: value.workspaceId, label: value.label, path: value.path }, emoji.ok ? emoji.emoji : ""), setup), mode), repos.ok ? repos.repos : []), value.main === true), parseSpaceLimits(value.limits)), checkSpendOverride(value.spend) ?? null), typeof value.lead === "boolean" ? value.lead : undefined), value.handover !== false), value.untrusted !== true), allowRules), parseCap(value.cap))
  const source = typeof value.source === "string" && value.path !== null ? parseRepoSpec(value.source) : null
  const withSource: Entry = source === null ? base : { ...base, source: `${source.org}/${source.repo}` }
  const roles = parseRoleModels(value.roles)
  const withRoles: Entry = Object.keys(roles).length === 0 ? withSource : { ...withSource, roles }
  const withAnswer = withFinish(withRoles, parseFinish(value.finish))
  const entry: Entry = value.outside === true && value.path !== null ? { ...withAnswer, outside: true } : withAnswer
  // A hand-edited topic, link list or emoji that no longer passes the checks is dropped, the folder kept.
  const checked = checkSpaceAbout({ topic: value.topic ?? "", links: value.links ?? [] })
  const withAuto = withWorkflow(withTopicState(withAutoLinks(entry, parseAutoLinks(value.autoLinks, value.moreLinks, value.linksRemoved)), parseTopicState(value)), isWorkflow(value.workflow) ? value.workflow : undefined, value.workflowSet === true)
  return checked.ok ? withAbout(withAuto, checked.about) : withAuto
}

function isWorkflow(value: unknown): value is Workflow {
  return value === "owner" || value === "off"
}

// set: the owner chose it; otherwise Got6 set it (detected when the space was made, or the one-time seed).
function withWorkflow(entry: Entry, workflow: Workflow | undefined, set: boolean): Entry {
  const { workflow: _old, workflowSet: _oldSet, ...rest } = entry
  if (workflow === undefined) return rest
  return { ...rest, workflow, ...(set ? { workflowSet: true as const } : {}) }
}

// The one-time "every space to Auto" (owner, 2026-12-01) is marked by an entry no space can match, so the file stays a
// plain list. Kept out of the entries and written last, so the cap never drops it.
const MODES_AUTO_MARKER = { workspaceId: "", label: "", path: null, modesAuto: true }

// The one-time cleanup of commit links Got6 added (owner, 2026-12-01), marked the same way.
const COMMITS_DROPPED_MARKER = { workspaceId: "", label: "", path: null, commitsDropped: true }

// The one-time cleanup of two stray auto PR links, marked the same way.
const STRAY_PRS_DROPPED_MARKER = { workspaceId: "", label: "", path: null, strayPrsDropped: true }

// The one-time workflow pack seed (owner, 2026-12-10): spaces with a .superpowers folder start with it on.
const WORKFLOW_SEEDED_MARKER = { workspaceId: "", label: "", path: null, workflowSeeded: true }

function isWorkflowSeededMarker(value: unknown): boolean {
  return isRecord(value) && value.workspaceId === "" && value.workflowSeeded === true
}

function isStrayPrsDroppedMarker(value: unknown): boolean {
  return isRecord(value) && value.workspaceId === "" && value.strayPrsDropped === true
}

function isModesAutoMarker(value: unknown): boolean {
  return isRecord(value) && value.workspaceId === "" && value.modesAuto === true
}

function isCommitsDroppedMarker(value: unknown): boolean {
  return isRecord(value) && value.workspaceId === "" && value.commitsDropped === true
}

interface Marks {
  modesAuto: boolean
  commitsDropped: boolean
  strayPrsDropped: boolean
  workflowSeeded: boolean
}

function parseFile(raw: string | null): { entries: Entry[] } & Marks {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!Array.isArray(parsed)) return { entries: [], modesAuto: false, commitsDropped: false, strayPrsDropped: false, workflowSeeded: false }
    const marker = (value: unknown): boolean => isModesAutoMarker(value) || isCommitsDroppedMarker(value) || isStrayPrsDroppedMarker(value) || isWorkflowSeededMarker(value)
    const entries = parsed.flatMap((value) => (marker(value) ? [] : (toEntry(value) ?? []))).slice(-MAX_SPACE_HOMES)
    return { entries, modesAuto: parsed.some(isModesAutoMarker), commitsDropped: parsed.some(isCommitsDroppedMarker), strayPrsDropped: parsed.some(isStrayPrsDroppedMarker), workflowSeeded: parsed.some(isWorkflowSeededMarker) }
  } catch {
    return { entries: [], modesAuto: false, commitsDropped: false, strayPrsDropped: false, workflowSeeded: false }
  }
}

function parseEntries(raw: string | null): Entry[] {
  return parseFile(raw).entries
}

// Empty fields are left out, so a file without topics or emojis looks as before.
function withAbout(entry: Entry, about: SpaceAbout): Entry {
  const { topic: _topic, links: _links, ...base } = entry
  return { ...base, ...(about.topic === "" ? {} : { topic: about.topic }), ...(about.links.length === 0 ? {} : { links: about.links }) }
}

function withAutoLinks(entry: Entry, auto: AutoLinkState): Entry {
  const { autoLinks: _shown, moreLinks: _more, linksRemoved: _removed, ...rest } = entry
  return {
    ...rest,
    ...(auto.shown.length === 0 ? {} : { autoLinks: auto.shown }),
    ...(auto.more.length === 0 ? {} : { moreLinks: auto.more }),
    ...(auto.removed.length === 0 ? {} : { linksRemoved: auto.removed }),
  }
}

function autoOf(entry: Entry | undefined): AutoLinkState {
  return entry === undefined ? EMPTY_AUTO_LINKS : { shown: entry.autoLinks ?? [], more: entry.moreLinks ?? [], removed: entry.linksRemoved ?? [] }
}

type TopicState = Pick<Entry, "topicBy" | "topicHistory" | "autoText">

function parseTopicBy(value: unknown): Entry["topicBy"] {
  if (!isRecord(value) || (value.by !== "owner" && value.by !== "auto") || typeof value.at !== "string" || !Number.isFinite(Date.parse(value.at))) return undefined
  return { by: value.by, at: value.at }
}

function parseTopicState(value: Record<string, unknown>): TopicState {
  const autoText = typeof value.autoText === "string" && value.autoText.length <= MAX_TOPIC ? value.autoText : ""
  return { topicBy: parseTopicBy(value.topicBy), topicHistory: parseTopicHistory(value.topicHistory), autoText }
}

function withTopicState(entry: Entry, state: TopicState): Entry {
  const { topicBy: _by, topicHistory: _history, autoText: _text, ...rest } = entry
  return {
    ...rest,
    ...(state.topicBy === undefined ? {} : { topicBy: state.topicBy }),
    ...(state.topicHistory === undefined || state.topicHistory.length === 0 ? {} : { topicHistory: state.topicHistory }),
    ...(state.autoText === undefined || state.autoText === "" ? {} : { autoText: state.autoText }),
  }
}

function topicStateOf(entry: Entry): TopicState {
  return { topicBy: entry.topicBy, topicHistory: entry.topicHistory, autoText: entry.autoText }
}

// The current topic as a history version; an unknown time reads as the epoch.
function currentVersion(entry: Entry): TopicVersion {
  return { text: entry.topic ?? "", by: entry.topicBy?.by ?? "owner", at: entry.topicBy?.at ?? new Date(0).toISOString() }
}

// A new topic: the old one goes into history.
function withNewTopic(entry: Entry, topic: string, by: TopicAuthor, at: string): Entry {
  if ((entry.topic ?? "") === topic) return entry
  const history = pushVersion(entry.topicHistory ?? [], currentVersion(entry))
  const { topic: _old, ...rest } = withTopicState(entry, { ...topicStateOf(entry), topicBy: { by, at }, topicHistory: history })
  return topic === "" ? rest : { ...rest, topic }
}

function withEmoji(entry: Entry, emoji: string): Entry {
  const { emoji: _old, ...rest } = entry
  return emoji === "" ? rest : { ...rest, emoji }
}

function withSetup(entry: Entry, setup: string): Entry {
  const { setup: _old, ...rest } = entry
  return setup === "" ? rest : { ...rest, setup }
}

function withMode(entry: Entry, mode: PermissionMode): Entry {
  const { mode: _old, ...rest } = entry
  return mode === DEFAULT_PERMISSION_MODE ? rest : { ...rest, mode }
}

export const MAX_ALLOW_RULES = 50
const MAX_ALLOW_RULE = 200

// Plain text only: no line breaks and no comma (it would split a start argument list).
export function isAllowRuleText(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value.length <= MAX_ALLOW_RULE && !/[\u0000-\u001f\u007f,]/.test(value)
}

function withAllowRules(entry: Entry, rules: readonly string[]): Entry {
  const { allowRules: _old, ...rest } = entry
  const kept = [...new Set(rules)].slice(-MAX_ALLOW_RULES)
  return kept.length === 0 ? rest : { ...rest, allowRules: kept }
}

function withRepos(entry: Entry, repos: readonly string[]): Entry {
  const { repos: _old, ...rest } = entry
  return repos.length === 0 ? rest : { ...rest, repos: [...repos] }
}

function withLimits(entry: Entry, limits: SpaceLimits | null): Entry {
  const { limits: _old, ...rest } = entry
  return limits === null ? rest : { ...rest, limits: { ...limits, args: [...limits.args] } }
}

function withCap(entry: Entry, cap: { agent: number | null; space: number | null }): Entry {
  const { cap: _old, ...rest } = entry
  if (cap.agent === null && cap.space === null) return rest
  return { ...rest, cap: { ...(cap.agent === null ? {} : { agent: cap.agent }), ...(cap.space === null ? {} : { space: cap.space }) } }
}

function parseCap(value: unknown): { agent: number | null; space: number | null } {
  const one = (x: unknown): number | null => checkSpendOverride(x) ?? null
  return isRecord(value) ? { agent: one(value.agent), space: one(value.space) } : { agent: null, space: null }
}

function withSpend(entry: Entry, tokens: number | null): Entry {
  const { spend: _old, ...rest } = entry
  return tokens === null ? rest : { ...rest, spend: tokens }
}

function withFinish(entry: Entry, finish: SpaceFinish | null): Entry {
  const { finish: _old, ...rest } = entry
  return finish === null ? rest : { ...rest, finish }
}

function withMain(entry: Entry, on: boolean): Entry {
  const { main: _old, ...rest } = entry
  return on ? { ...rest, main: true } : rest
}

function withRoles(entry: Entry, roles: RoleModels): Entry {
  const { roles: _old, ...rest } = entry
  return Object.keys(roles).length === 0 ? rest : { ...rest, roles }
}

function withAutoHandover(entry: Entry, on: boolean): Entry {
  const { handover: _old, ...rest } = entry
  return on ? rest : { ...rest, handover: false }
}

// Stored only when off: an entry without it is trusted, as every space was before the switch.
function withTrusted(entry: Entry, on: boolean): Entry {
  const { untrusted: _old, ...rest } = entry
  return on ? rest : { ...rest, untrusted: true }
}

// Stored either way once set, so a later default never flips a space the owner turned off.
function withLead(entry: Entry, on: boolean | undefined): Entry {
  const { lead: _old, ...rest } = entry
  return on === undefined ? rest : { ...rest, lead: on }
}

function isBare(entry: Entry): boolean {
  return entry.path === null && entry.emoji === undefined && entry.setup === undefined && entry.mode === undefined && entry.allowRules === undefined && entry.repos === undefined && entry.main === undefined && entry.lead === undefined && entry.handover === undefined && entry.untrusted === undefined && entry.limits === undefined && entry.spend === undefined && entry.cap === undefined && isEmptyAbout(aboutOf(entry)) && entry.autoLinks === undefined && entry.moreLinks === undefined && entry.linksRemoved === undefined && entry.topicHistory === undefined && entry.autoText === undefined && entry.workflow === undefined && entry.roles === undefined && entry.finish === undefined
}

function aboutOf(entry: Entry | undefined): SpaceAbout {
  return entry === undefined ? EMPTY_ABOUT : { topic: entry.topic ?? "", links: entry.links ?? [] }
}

function sameLabel(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

// The app remembers the folder each space was created in.
export async function openSpaceHomes(dir: string, now: () => number = Date.now): Promise<SpaceHomes> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, SPACES_FILE)
  const loaded = parseFile(await readOptional(file))
  let entries = loaded.entries
  let modesAuto = loaded.modesAuto
  let commitsDropped = loaded.commitsDropped
  let strayPrsDropped = loaded.strayPrsDropped
  let workflowSeeded = loaded.workflowSeeded

  let queue: Promise<unknown> = Promise.resolve()
  const save = (next: Entry[], over: Partial<Marks> = {}): Promise<void> => {
    const marks: Marks = { modesAuto, commitsDropped, strayPrsDropped, workflowSeeded, ...over }
    return writeAtomically(file, JSON.stringify([...next, ...(marks.modesAuto ? [MODES_AUTO_MARKER] : []), ...(marks.commitsDropped ? [COMMITS_DROPPED_MARKER] : []), ...(marks.strayPrsDropped ? [STRAY_PRS_DROPPED_MARKER] : []), ...(marks.workflowSeeded ? [WORKFLOW_SEEDED_MARKER] : [])]))
  }
  const update = (change: (current: Entry[]) => Entry[] | null): Promise<void> => {
    const write = async (): Promise<void> => {
      const next = change(entries)
      if (next === null) return
      await save(next)
      entries = next
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  const find = (list: Entry[], space: EngineSpace): Entry | undefined =>
    list.find((candidate) => candidate.workspaceId === space.id && sameLabel(candidate.label, space.label))
  // A topic, links or emoji; an entry left with nothing is dropped.
  const change = (space: EngineSpace, edit: (entry: Entry) => Entry): Promise<void> =>
    update((current) => {
      const found = find(current, space)
      if (found) {
        const next = edit(found)
        if (next === found) return null
        return isBare(next) ? current.filter((entry) => entry !== found) : current.map((entry) => (entry === found ? next : entry))
      }
      const next = edit({ workspaceId: space.id, label: space.label, path: null })
      if (isBare(next)) return null
      // An entry under another label belongs to an earlier space that had this id.
      return [...current.filter((other) => other.workspaceId !== space.id), next].slice(-MAX_SPACE_HOMES)
    })
  return {
    get(space) {
      return find(entries, space)?.path ?? null
    },
    async set(space, folder, created = false, untrusted = false, source = null, outside = false) {
      // Only a space Got6 just made is looked at, once: a later setting is never replaced by detection.
      const detected = created && find(entries, space)?.workflow === undefined && (await detectWorkflow(folder).catch(() => false))
      // Newest last, so the cap drops the oldest. The same space keeps its topic, links and emoji.
      return update((current) => {
        const found = find(current, space)
        const kept = {
          ...(found?.workflow === undefined ? (detected ? { workflow: "owner" as const } : {}) : { workflow: found.workflow, ...(found.workflowSet === true ? { workflowSet: true as const } : {}) }),
          ...(found?.emoji === undefined ? {} : { emoji: found.emoji }),
          ...(found?.setup === undefined ? {} : { setup: found.setup }),
          ...(found?.mode === undefined ? {} : { mode: found.mode }),
          ...(found?.repos === undefined ? {} : { repos: found.repos }),
          ...(found?.main === undefined ? {} : { main: found.main }),
          ...(found?.lead === undefined ? (created ? { lead: true } : {}) : { lead: found.lead }),
          ...(found?.untrusted === true || untrusted ? { untrusted: true as const } : {}),
          ...(outside || (found?.outside === true && found.path === folder) ? { outside: true as const } : {}),
          ...(source !== null ? { source } : found?.source !== undefined && found.path === folder ? { source: found.source } : {}),
          ...(found?.limits === undefined ? {} : { limits: found.limits }),
          ...(found?.spend === undefined ? {} : { spend: found.spend }),
          ...(found?.cap === undefined ? {} : { cap: found.cap }),
          ...(found?.finish === undefined ? {} : { finish: found.finish }),
          ...(found?.topicBy === undefined ? {} : { topicBy: found.topicBy }),
          ...(found?.topicHistory === undefined ? {} : { topicHistory: found.topicHistory }),
          ...(found?.autoText === undefined ? {} : { autoText: found.autoText }),
          ...(found?.roles === undefined ? {} : { roles: found.roles }),
        }
        const entry = withAutoLinks(withAbout({ workspaceId: space.id, label: space.label, path: folder, ...kept }, aboutOf(found)), autoOf(found))
        return [...current.filter((other) => other.workspaceId !== space.id), entry].slice(-MAX_SPACE_HOMES)
      })
    },
    relabel(space, label) {
      return update((current) => {
        const found = find(current, space)
        return found ? current.map((entry) => (entry === found ? { ...entry, label } : entry)) : null
      })
    },
    remove(workspaceId) {
      return update((current) => (current.some((entry) => entry.workspaceId === workspaceId) ? current.filter((entry) => entry.workspaceId !== workspaceId) : null))
    },
    about(space) {
      return aboutOf(find(entries, space))
    },
    setAbout(space, about, owner) {
      return change(space, (entry) => {
        const auto = owner === undefined ? autoOf(entry) : ownerSaved(autoOf(entry), aboutOf(entry).links, about.links, owner)
        const topic = withNewTopic(entry, about.topic, "owner", new Date(now()).toISOString())
        return withAutoLinks(withAbout(topic, about), auto)
      })
    },
    promptAbout(space) {
      const found = find(entries, space)
      const about = aboutOf(found)
      return { ...about, topic: found === undefined ? "" : ownerTopic(about.topic, found.topicBy?.by ?? "owner", found.topicHistory ?? []) }
    },
    topicInfo(space) {
      const found = find(entries, space)
      return { by: found?.topicBy?.by ?? "owner", at: found?.topicBy?.at ?? null, history: [...(found?.topicHistory ?? [])] }
    },
    async restoreTopic(space, index) {
      let restored = false
      await change(space, (entry) => {
        const history = entry.topicHistory ?? []
        const version = history[index]
        if (version === undefined) return entry
        restored = true
        const rest = withTopicState(entry, { ...topicStateOf(entry), topicHistory: history.filter((_, at) => at !== index) })
        return withNewTopic(rest, version.text, "owner", new Date(now()).toISOString())
      })
      return restored
    },
    autoLinks(space) {
      return autoOf(find(entries, space))
    },
    editAutoLinks(space, edit) {
      return change(space, (entry) => {
        const auto = autoOf(entry)
        const next = edit({ links: aboutOf(entry).links, auto, topic: entry.topic ?? "" })
        if (next === null) return entry
        const nextAuto = next.auto ?? auto
        const text = next.topic === undefined ? "" : cleanStatus(next.topic)
        const writes = text !== "" && text !== (entry.autoText ?? "")
        if (sameAutoLinks(auto, nextAuto) && !writes) return entry
        const linked = withAutoLinks(entry, nextAuto)
        if (!writes) return linked
        const topic = withNewTopic(linked, text, "auto", new Date(now()).toISOString())
        return withTopicState(topic, { ...topicStateOf(topic), autoText: text })
      })
    },
    emoji(space) {
      return find(entries, space)?.emoji ?? ""
    },
    setEmoji(space, emoji) {
      return change(space, (entry) => withEmoji(entry, emoji))
    },
    setupCommand(space) {
      return find(entries, space)?.setup ?? ""
    },
    setSetupCommand(space, command) {
      return change(space, (entry) => withSetup(entry, command))
    },
    permissionMode(space) {
      return find(entries, space)?.mode ?? DEFAULT_PERMISSION_MODE
    },
    setPermissionMode(space, mode) {
      return change(space, (entry) => withMode(entry, mode))
    },
    allowRules(space) {
      return [...(find(entries, space)?.allowRules ?? [])]
    },
    addAllowRule(space, rule) {
      if (!isAllowRuleText(rule)) return Promise.reject(new Error("bad_rule"))
      return change(space, (entry) => ((entry.allowRules ?? []).includes(rule) ? entry : withAllowRules(entry, [...(entry.allowRules ?? []), rule])))
    },
    removeAllowRule(space, rule) {
      return change(space, (entry) => ((entry.allowRules ?? []).includes(rule) ? withAllowRules(entry, (entry.allowRules ?? []).filter((kept) => kept !== rule)) : entry))
    },
    modesToAuto() {
      // In the write queue, after every earlier write; once marked it never runs again.
      let changed: EngineSpace[] = []
      const write = async (): Promise<void> => {
        if (modesAuto) return
        changed = entries.filter((entry) => entry.mode !== undefined).map((entry) => ({ id: entry.workspaceId, label: entry.label }))
        const next = entries.map((entry) => (entry.mode === undefined ? entry : withMode(entry, DEFAULT_PERMISSION_MODE))).filter((entry) => !isBare(entry))
        await save(next, { modesAuto: true })
        entries = next
        modesAuto = true
      }
      const next = queue.then(write)
      queue = next.catch(() => undefined)
      return next.then(() => changed)
    },
    dropAutoCommits() {
      // Same queue and marker rule as modesToAuto. Owner links and removed keys are left alone.
      let dropped = 0
      const write = async (): Promise<void> => {
        if (commitsDropped) return
        const next = entries.map((entry) => {
          const before = autoOf(entry)
          const after = withoutCommitLinks(before)
          dropped += before.shown.length + before.more.length - after.shown.length - after.more.length
          return sameAutoLinks(before, after) ? entry : withAutoLinks(entry, after)
        }).filter((entry) => !isBare(entry))
        await save(next, { commitsDropped: true })
        entries = next
        commitsDropped = true
      }
      const next = queue.then(write)
      queue = next.catch(() => undefined)
      return next.then(() => dropped)
    },
    dropStrayPrs() {
      // Same queue and marker rule as dropAutoCommits.
      let dropped = 0
      const write = async (): Promise<void> => {
        if (strayPrsDropped) return
        const next = entries.map((entry) => {
          const before = autoOf(entry)
          const after = withoutStrayPrs(before)
          dropped += before.shown.length + before.more.length - after.shown.length - after.more.length
          return sameAutoLinks(before, after) ? entry : withAutoLinks(entry, after)
        }).filter((entry) => !isBare(entry))
        await save(next, { strayPrsDropped: true })
        entries = next
        strayPrsDropped = true
      }
      const next = queue.then(write)
      queue = next.catch(() => undefined)
      return next.then(() => dropped)
    },
    extraRepos(space) {
      return [...(find(entries, space)?.repos ?? [])]
    },
    setExtraRepos(space, repos) {
      return change(space, (entry) => withRepos(entry, repos))
    },
    limits(space) {
      const found = find(entries, space)?.limits
      return found === undefined ? null : { ...found, args: [...found.args] }
    },
    setLimits(space, limits) {
      return change(space, (entry) => withLimits(entry, limits))
    },
    spendLimit(space) {
      return find(entries, space)?.spend ?? null
    },
    setSpendLimit(space, tokens) {
      return change(space, (entry) => withSpend(entry, tokens))
    },
    finish(space) {
      return find(entries, space)?.finish ?? null
    },
    setFinish(space, finish) {
      return change(space, (entry) => withFinish(entry, finish))
    },
    spendCap(space) {
      const found = find(entries, space)?.cap
      return { agent: found?.agent ?? null, space: found?.space ?? null }
    },
    setSpendCap(space, cap) {
      return change(space, (entry) => withCap(entry, cap))
    },
    startInMain(space) {
      return find(entries, space)?.main === true
    },
    setStartInMain(space, on) {
      return change(space, (entry) => withMain(entry, on))
    },
    leadMessages(space) {
      return find(entries, space)?.lead !== false
    },
    setLeadMessages(space, on) {
      return change(space, (entry) => withLead(entry, on))
    },
    roleModels(space) {
      return find(entries, space)?.roles ?? {}
    },
    allRoleModels() {
      return entries.flatMap((entry) => (entry.roles === undefined ? [] : [{ id: entry.workspaceId, label: entry.label, roles: entry.roles }]))
    },
    setRoleChoice(space, role, choice) {
      return change(space, (entry) => {
        const was = entry.roles ?? {}
        const next = withRoleChoice(was, role, choice)
        return next === was ? entry : withRoles(entry, next)
      })
    },
    autoHandover(space) {
      return find(entries, space)?.handover !== false
    },
    setAutoHandover(space, on) {
      return change(space, (entry) => withAutoHandover(entry, on))
    },
    trusted(space) {
      return find(entries, space)?.untrusted !== true
    },
    source(space) {
      return find(entries, space)?.source ?? null
    },
    outside(space) {
      return find(entries, space)?.outside === true
    },
    setTrusted(space, on) {
      return change(space, (entry) => withTrusted(entry, on))
    },
    workflow(space) {
      return find(entries, space)?.workflow ?? "off"
    },
    workflowSource(space) {
      const found = find(entries, space)
      return found?.workflow === undefined ? "default" : found.workflowSet === true ? "set" : "detected"
    },
    setWorkflow(space, value) {
      return change(space, (entry) => withWorkflow(entry, value, true))
    },
    async seedWorkflow(has, moreFolders = () => [], others = []) {
      // Same queue and marker rule as modesToAuto. The folders are looked at first, outside the queue; a space with a
      // setting of its own by then keeps it.
      if (workflowSeeded) return []
      const found: EngineSpace[] = []
      const spaces = [...entries.map((entry) => ({ id: entry.workspaceId, label: entry.label })), ...others.filter((space) => find(entries, space) === undefined)]
      for (const space of spaces) {
        const entry = find(entries, space)
        if (entry?.workflow !== undefined) continue
        const folders = [...(entry?.path ? [entry.path] : []), ...(entry?.repos ?? []), ...moreFolders(space)]
        for (const folder of [...new Set(folders)]) {
          if (await has(folder).catch(() => false)) {
            found.push(space)
            break
          }
        }
      }
      const changed: EngineSpace[] = []
      const write = async (): Promise<void> => {
        if (workflowSeeded) return
        let next = entries
        for (const space of found) {
          const entry = find(next, space)
          if (entry?.workflow !== undefined) continue
          changed.push(space)
          next = entry === undefined ? [...next.filter((other) => other.workspaceId !== space.id), withWorkflow({ workspaceId: space.id, label: space.label, path: null }, "owner", false)].slice(-MAX_SPACE_HOMES) : next.map((other) => (other === entry ? withWorkflow(entry, "owner", false) : other))
        }
        await save(next, { workflowSeeded: true })
        entries = next
        workflowSeeded = true
      }
      const next = queue.then(write)
      queue = next.catch(() => undefined)
      return next.then(() => changed)
    },
    anyStartInMain() {
      return entries.some((entry) => entry.main === true)
    },
  }
}

export const MODES_AUTO_NOTE = "Permissions set to Auto (owner, 2026-12-01)"

// On start, once: every space to Auto, with one quiet note in each space changed. A failure is tried again next start.
export async function modesToAuto(homes: Pick<SpaceHomes, "modesToAuto">, notes: { addNote(note: { workspaceId: string; paneId: string; agentName: string; text: string }): Promise<unknown> }): Promise<void> {
  const changed = await homes.modesToAuto().catch(() => [])
  for (const space of changed) await notes.addNote({ workspaceId: space.id, paneId: "", agentName: "Got6", text: MODES_AUTO_NOTE }).catch(() => undefined)
}

// For the CLI, without opening the store: does any space start agents in the main checkout?
export async function anySpaceStartsInMain(dir: string): Promise<boolean> {
  return parseEntries(await readOptional(path.join(dir, SPACES_FILE)).catch(() => null)).some((entry) => entry.main === true)
}

// For seeding the trusted org list once: the folders of spaces whose repo is trusted, never a share.
export async function trustedSpaceFolders(dir: string): Promise<string[]> {
  const entries = parseEntries(await readOptional(path.join(dir, SPACES_FILE)).catch(() => null))
  return entries.flatMap((entry) => (entry.path !== null && entry.untrusted !== true && !isRemotePath(entry.path) ? [entry.path] : []))
}

// Never stat a share on a poll: listing must not open network connections.
function folderExists(folder: string): Promise<boolean> {
  return isRemotePath(folder) ? Promise.resolve(true) : isDirectory(folder)
}

function mostCommonCwd(workspaceId: string, agents: readonly FolderAgent[]): string | null {
  const counts = new Map<string, number>()
  for (const agent of agents) {
    if (agent.workspaceId === workspaceId && agent.cwd !== "") counts.set(agent.cwd, (counts.get(agent.cwd) ?? 0) + 1)
  }
  let best: string | null = null
  // Map keeps first-seen order, so a tie goes to the earliest in the snapshot.
  for (const [cwd, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = cwd
  return best
}

export async function homeFolderOf(
  workspaceId: string,
  stored: string | null,
  agents: readonly FolderAgent[],
  exists: (folder: string) => Promise<boolean> = folderExists,
): Promise<string | null> {
  if (stored !== null && (await exists(stored))) return stored
  return mostCommonCwd(workspaceId, agents)
}

function labelOf(info: FolderInfo): string {
  return info.branch === null ? info.repo : `${info.repo} · ${info.branch}`
}

export interface HomeResolver {
  homeFolder(space: EngineSpace, agents: readonly FolderAgent[]): Promise<string | null>
  // Checks the stored folder now, not from the poll cache: for starting something in it.
  currentHomeFolder(space: EngineSpace, agents: readonly FolderAgent[]): Promise<string | null>
  spaces(snapshot: Pick<EngineSnapshot, "spaces"> & { agents: readonly FolderAgent[] }): Promise<Space[]>
}

function isPlainSpacePath(root: string | undefined, home: string): boolean {
  return root !== undefined && isSpaceFolderPath(root, home)
}

export function createHomeResolver(
  homes: SpaceHomes,
  options: { now?: () => number; describe?: (folder: string) => Promise<FolderInfo>; managedRoot?: string } = {},
): HomeResolver {
  const now = options.now ?? Date.now
  const { managedRoot } = options
  const isManaged = (home: string | null): boolean => {
    const root = managedRoot
    return home !== null && root !== undefined && isInsideRoot(root, home)
  }
  const describe = options.describe ?? ((folder: string) => describeFolder(folder))
  // Every state poll asks, so each path is checked at most once per few seconds.
  const cache = new Map<string, { at: number; info: Promise<HomeInfo> }>()

  const lookUp = async (folder: string): Promise<HomeInfo> => {
    if (isRemotePath(folder)) return { exists: true, label: lastSegment(folder), isRepo: true }
    const [exists, info] = await Promise.all([isDirectory(folder), describe(folder)])
    const spec = info.isRepo ? remoteRepoSpec((await readOriginUrl(folder).catch(() => null)) ?? "") : null
    return { exists, label: labelOf(info), isRepo: info.isRepo, ...(spec === null ? {} : { github: `${spec.org}/${spec.repo}` }) }
  }

  const infoOf = (folder: string): Promise<HomeInfo> => {
    const at = now()
    const hit = cache.get(folder)
    if (hit && at - hit.at < INFO_TTL_MS) return hit.info
    if (cache.size >= MAX_CACHED_INFO) {
      for (const [key, value] of cache) if (at - value.at >= INFO_TTL_MS) cache.delete(key)
      if (cache.size >= MAX_CACHED_INFO) cache.clear()
    }
    const info = lookUp(folder)
    cache.set(folder, { at, info })
    return info
  }

  const homeFolder = (space: EngineSpace, agents: readonly FolderAgent[]): Promise<string | null> =>
    homeFolderOf(space.id, homes.get(space), agents, async (folder) => (await infoOf(folder)).exists)

  return {
    homeFolder,
    currentHomeFolder: (space, agents) => homeFolderOf(space.id, homes.get(space), agents),
    spaces: (snapshot) =>
      Promise.all(
        snapshot.spaces.map(async (space) => {
          const home = await homeFolder(space, snapshot.agents)
          const emoji = homes.emoji(space)
          const extraRepos = homes.extraRepos(space)
          const limits = homes.limits(space)
          const spend = homes.spendLimit(space)
          const auto = homes.autoLinks(space)
          const finish = homes.finish(space)
          const topicInfo = homes.topicInfo(space)
          const info = home === null ? null : await infoOf(home)
          // A plain space folder is no repo, so it gets no worktree; a clone of an org named "spaces" stays managed.
          const plain = home !== null && info !== null && !info.isRepo && isPlainSpacePath(managedRoot, home)
          return {
            ...space,
            homeFolder: home,
            homeLabel: info === null ? null : info.label,
            ...(info?.github === undefined ? {} : { github: info.github }),
            ...homes.about(space),
            ...(auto.shown.length === 0 ? {} : { autoLinks: auto.shown.map(autoLinkView) }),
            ...(auto.more.length === 0 ? {} : { moreLinks: auto.more.map(autoLinkView) }),
            ...(topicInfo.by === "auto" && topicInfo.at !== null ? { topicAutoAt: topicInfo.at } : {}),
            ...(topicInfo.history.length === 0 ? {} : { topicHistory: topicInfo.history }),
            ...(emoji === "" ? {} : { emoji }),
            ...(plain ? { folderSpace: true } : isManaged(home) ? { managed: true } : {}),
            ...(extraRepos.length === 0 ? {} : { extraRepos }),
            ...(limits === null ? {} : { limitedBy: limits.source }),
            ...(spend === null ? {} : { spendLimit: spend }),
            ...(finish === null ? {} : { finish }),
            ...(homes.autoHandover(space) ? {} : { autoHandoverOff: true as const }),
          }
        }),
      ),
  }
}
