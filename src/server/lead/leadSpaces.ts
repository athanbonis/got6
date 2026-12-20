import { isRecord } from "../../shared/guards.js"
import type { DoneTarget } from "../../shared/leadDone.js"
import { agentTarget } from "../../shared/leadDone.js"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import { MAX_LINKS, MAX_TOPIC, type SpaceAbout, type SpaceLink } from "../../shared/spaceAbout.js"
import type { SpaceGroup } from "../../shared/spaceGroups.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import { findSpace, routeErrorText, type ChangeResult, type Structural } from "./leadStructural.js"
import { mineText } from "./leadTasks.js"
import type { CloneApprovals } from "../repos/repoTrust.js"
import { cloneFailureText, type CloneJobs } from "../repos/cloneJobs.js"
import { busyText, deleteNeedsOwner, deletionText, planDeletion } from "../spaces/spaceDeletion.js"
import type { WorktreeInfo } from "../../shared/types.js"
import type { CloneResult } from "../repos/managedRepo.js"
import type { RepoSpec } from "../../shared/repoSpec.js"
import { pickLeadAccount, type AccountPick, type LeadAccountKind } from "./leadAccounts.js"

// Lead desk, clone plan steps 4 and 6: create_space, rename, set_space_about, group, attach_repo and detach_repo. Each
// through the owner's own route, so its guard and checks apply; tier "just do, and log it". Never the desk. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]
type AgentLookup = { ok: true; agent: SnapshotAgent; space: string } | { ok: false; error: string }

export const GROUP_OPS = ["create", "rename", "move", "place", "delete"] as const
type GroupOp = (typeof GROUP_OPS)[number]

export interface LeadSpacesDeps {
  route: (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body: unknown) => Promise<{ status: number; body: unknown }>
  structural: Structural
  deskWorkspaceId: () => string | null
  leadPaneId: () => string | null
  isMine: (agent: SnapshotAgent) => boolean
  findAgent: (snapshot: EngineSnapshot, agent: unknown, space: unknown) => AgentLookup
  groups: (snapshot: EngineSnapshot) => readonly SpaceGroup[]
  about: (space: EngineSpace) => SpaceAbout
  // Repos attached to a plain-folder space.
  attached: (workspaceId: string) => readonly AttachedRepo[]
  // The owner's one-time card permissions to clone a GitHub repo; without them nothing is cloned.
  clones?: Pick<CloneApprovals, "allowed" | "take">
  // The owner's one-time card permission to delete a space, by its id; without it the lead deletes nothing.
  deletes?: Pick<CloneApprovals, "allowed" | "take" | "allow">
  // Idle: not in a turn and not waiting on the owner.
  isIdle?: (agent: SnapshotAgent) => boolean
  // Multiple accounts, read fresh at each call; without it the account field refuses.
  accounts?: () => readonly LeadAccountKind[]
  // True for a space with its own repo (not a plain folder); attach_repo then points to a card for Extra repos.
  repoSpace?: (space: EngineSpace) => Promise<boolean>
  // attach_repo clones in the background when these are given; without them it clones inside the call.
  background?: {
    jobs: CloneJobs
    // Whether the repo is already there to reuse.
    present: (spec: RepoSpec) => Promise<boolean>
    clone: (spec: RepoSpec) => Promise<CloneResult>
    // A line for the lead's next nudge.
    notice: (text: string) => void
  }
}

// A clone puts someone else's code on the owner's machine: the owner says yes first, on a card.
export function cloneNeedsOwner(repo: string): string {
  return `Cloning ${repo} needs the owner first: put it on Decisions with an option { action: { kind: "clone", repo: "${repo}", space: "<the new space's name>" } }, then call this again once it's picked. Its space starts untrusted.`
}

// A repo space has Extra repos, not attached repos; the owner picks that on a card.
export function repoSpaceNeedsOwner(space: string, repo: string): string {
  return `${space} is a repo space: put ${repo} on Decisions with an option { action: { kind: "attach_repo", space: "${space}", repo: "${repo}" } }. It goes in the space's Extra repos once the owner picks it.`
}

export interface AttachedRepo {
  id: string
  name: string
  path: string
  github?: string
}

export const DECISIONS_LOCAL_REPO = "A local folder needs the owner: put it on Decisions."

export function spaceTarget(space: { id: string; label: string }): DoneTarget {
  return { kind: "space", id: space.id, name: space.label, workspaceId: space.id }
}

const NAME_MAX = 100

function text(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null
  if (typeof value !== "string" || value.length > max) return undefined
  return value.trim()
}

const enc = encodeURIComponent

export interface LeadSpaces {
  createSpace(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  rename(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  setAbout(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  spaceLink(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  deleteSpace(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  group(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  attachRepo(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  detachRepo(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
}

function checkLinks(value: unknown): SpaceLink[] | null | undefined {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value) || value.length > MAX_LINKS) return undefined
  const links: SpaceLink[] = []
  for (const link of value) {
    if (!isRecord(link) || typeof link.label !== "string" || typeof link.url !== "string") return undefined
    links.push({ label: link.label, url: link.url })
  }
  return links
}

export function createLeadSpaces(deps: LeadSpacesDeps): LeadSpaces {
  const { route, structural } = deps
  const desk = deps.deskWorkspaceId

  // The account field of create_space and set_space_about; null when not given.
  const accountArg = (input: Record<string, unknown>): AccountPick | null => {
    if (input.account === undefined || input.account === null || input.account === "") return null
    if (!deps.accounts) return { ok: false, error: "Accounts can't be set here." }
    return pickLeadAccount(deps.accounts(), input.account, input.account_kind)
  }
  // Through the owner's route, so its checks apply; null when set, else why not.
  const setAccount = async (workspaceId: string, pick: Extract<AccountPick, { ok: true }>): Promise<string | null> => {
    const done = await route("PUT", `/api/spaces/${enc(workspaceId)}/account`, { kind: pick.kind, accountId: pick.id })
    return done.status === 204 ? null : routeErrorText(done.status, done.body)
  }

  const createSpace = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const name = text(input.name, NAME_MAX)
    if (!name) return { ok: false, error: "name: the new space's name." }
    const emoji = text(input.emoji, 20)
    const topic = text(input.topic, MAX_TOPIC)
    if (emoji === undefined) return { ok: false, error: "emoji: one emoji." }
    if (topic === undefined) return { ok: false, error: `topic: one line, up to ${MAX_TOPIC} characters.` }
    const repo = input.repo === undefined || input.repo === null || input.repo === "" ? null : parseRepoSpec(input.repo)
    if (repo === null && input.repo !== undefined && input.repo !== null && input.repo !== "") return { ok: false, error: "repo: a GitHub org/repo; local folders go on Decisions." }
    const short = repo === null ? null : `${repo.org}/${repo.repo}`
    const account = accountArg(input)
    if (account !== null && !account.ok) return account
    // A repo already on disk is only reused: no clone, so no card.
    const onDisk = repo !== null && deps.background !== undefined && (await deps.background.present(repo).catch(() => false))
    const needsCard = short !== null && !onDisk
    if (needsCard && deps.clones?.allowed(short) !== true) return { ok: false, error: cloneNeedsOwner(short) }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    // Used up here, in one step, before anything awaits: a second call can't share it.
    if (needsCard && deps.clones?.take(short) !== true) return { ok: false, error: cloneNeedsOwner(short) }
    let cwd: string | null = null
    if (short !== null) {
      const cloned = await route("POST", "/api/repos/clone", { repo: short })
      if (cloned.status !== 200 && cloned.status !== 201) return { ok: false, error: routeErrorText(cloned.status, cloned.body) }
      cwd = isRecord(cloned.body) && typeof cloned.body.path === "string" ? cloned.body.path : null
      if (cwd === null) return { ok: false, error: "The clone gave no folder. Tell the owner." }
    }
    const made = await route("POST", "/api/spaces", cwd === null ? { name } : { name, cwd })
    const workspaceId = made.status === 201 && isRecord(made.body) && typeof made.body.workspaceId === "string" ? made.body.workspaceId : null
    if (workspaceId === null) return { ok: false, error: made.status === 201 ? "It may have been made; call status." : routeErrorText(made.status, made.body) }
    const space = { id: workspaceId, label: name }
    const missed: string[] = []
    if (emoji) {
      const set = await route("PUT", `/api/spaces/${enc(workspaceId)}/emoji`, { emoji })
      if (set.status !== 204) missed.push(`emoji (${routeErrorText(set.status, set.body)})`)
    }
    if (topic) {
      const set = await route("PUT", `/api/spaces/${enc(workspaceId)}/about`, { topic, links: [] })
      if (set.status !== 204) missed.push(`topic (${routeErrorText(set.status, set.body)})`)
    }
    if (account !== null) {
      const set = await setAccount(workspaceId, account)
      if (set !== null) missed.push(`account (${set})`)
    }
    const what = `${repo === null ? "" : ` with ${repo.org}/${repo.repo}`}${account === null || missed.some((m) => m.startsWith("account")) ? "" : `, ${account.kindLabel} on ${account.label}`}`
    await structural.made(snapshot, { tool: "create_space", targets: [spaceTarget(space)], summary: `Created space ${name}${what}`, result: "created", undo: `Close ${name} (the owner's call)` }, { workspaceId, text: `made this space${what}.` })
    return { ok: true, text: `Created ${name}${what}.${missed.length === 0 ? "" : ` Not set: ${missed.join("; ")}.`}` }
  }

  const rename = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const name = text(input.name, NAME_MAX)
    if (!name) return { ok: false, error: "name: the new name." }
    const hasSpace = typeof input.space === "string" && input.space.trim() !== ""
    const hasAgent = typeof input.agent === "string" && input.agent.trim() !== ""
    if (hasSpace === hasAgent) return { ok: false, error: "Give space or agent, not both." }
    if (hasSpace) {
      const found = findSpace(snapshot, desk(), input.space)
      if (!found.ok) return found
      const { space } = found
      const refused = structural.limited()
      if (refused !== null) return { ok: false, error: refused }
      const done = await route("PATCH", `/api/spaces/${enc(space.id)}`, { name })
      if (done.status !== 204) return { ok: false, error: routeErrorText(done.status, done.body) }
      await structural.made(snapshot, { tool: "rename", targets: [spaceTarget({ id: space.id, label: name })], summary: `Renamed space ${space.label} to ${name}`, result: "renamed", undo: `rename space ${name} to ${space.label}` }, { workspaceId: space.id, text: `renamed this space from ${space.label}.` })
      return { ok: true, text: `Renamed ${space.label} to ${name}.` }
    }
    const found = deps.findAgent(snapshot, input.agent, undefined)
    if (!found.ok) return found
    const { agent } = found
    if (agent.paneId === deps.leadPaneId()) return { ok: false, error: "That is you; the owner renames you." }
    if (deps.isMine(agent)) return { ok: false, error: mineText(agent.name) }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    const done = await route("PATCH", `/api/agents/${enc(agent.paneId)}`, { name })
    if (done.status !== 204) return { ok: false, error: routeErrorText(done.status, done.body) }
    await structural.made(snapshot, { tool: "rename", targets: [agentTarget({ ...agent, name })], summary: `Renamed ${agent.name} in ${found.space} to ${name}`, result: "renamed", undo: `rename agent ${name} to ${agent.name}` }, { workspaceId: agent.workspaceId, text: `renamed ${agent.name} to ${name}.` })
    return { ok: true, text: `Renamed ${agent.name} to ${name}.` }
  }

  const setAbout = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const found = findSpace(snapshot, desk(), input.space)
    if (!found.ok) return found
    const { space } = found
    const topic = text(input.topic, MAX_TOPIC)
    if (topic === undefined) return { ok: false, error: `topic: one line, up to ${MAX_TOPIC} characters.` }
    const links = checkLinks(input.links)
    if (links === undefined) return { ok: false, error: `links: up to ${MAX_LINKS} of { label, url }.` }
    const emoji = text(input.emoji, 20)
    if (emoji === undefined) return { ok: false, error: "emoji: one emoji, or empty for none." }
    const account = accountArg(input)
    if (account !== null && !account.ok) return account
    if (topic === null && links === null && emoji === null && account === null) return { ok: false, error: "Give topic, links, emoji or account." }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    const before = deps.about(space)
    const changed: string[] = []
    if (topic !== null || links !== null) {
      const done = await route("PUT", `/api/spaces/${enc(space.id)}/about`, { topic: topic ?? before.topic, links: links ?? before.links })
      if (done.status !== 204) return { ok: false, error: routeErrorText(done.status, done.body) }
      if (topic !== null) changed.push(`topic "${topic}"`)
      if (links !== null) changed.push(`${links.length} links`)
    }
    if (emoji !== null) {
      const done = await route("PUT", `/api/spaces/${enc(space.id)}/emoji`, { emoji })
      if (done.status !== 204) return { ok: false, error: `${changed.length === 0 ? "" : `Set ${changed.join(", ")}, but not the emoji: `}${routeErrorText(done.status, done.body)}` }
      changed.push(emoji === "" ? "no emoji" : `emoji ${emoji}`)
    }
    if (account !== null) {
      const set = await setAccount(space.id, account)
      if (set !== null) return { ok: false, error: `${changed.length === 0 ? "" : `Set ${changed.join(", ")}, but not the account: `}${set}` }
      changed.push(`${account.kindLabel} account ${account.label}`)
    }
    const undo = topic !== null ? `Restore previous in ${space.label}'s About, or topic "${before.topic}"` : undefined
    await structural.made(snapshot, { tool: "set_space_about", targets: [spaceTarget(space)], summary: `${space.label}: ${changed.join(", ")}`, result: "set", ...(undo === undefined ? {} : { undo }) }, { workspaceId: space.id, text: `set ${changed.join(", ")}.` })
    return { ok: true, text: `Set ${changed.join(", ")} on ${space.label}.` }
  }

  // One link added or removed; the rest of the list and the topic stay as they are.
  const spaceLink = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const found = findSpace(snapshot, desk(), input.space)
    if (!found.ok) return found
    const { space } = found
    if (input.op !== "add" && input.op !== "remove") return { ok: false, error: 'op: "add" or "remove".' }
    const label = text(input.label, NAME_MAX)
    const url = text(input.url, 2000)
    if (label === undefined || url === undefined) return { ok: false, error: "label and url: short text." }
    if (input.op === "add" && (!label || !url)) return { ok: false, error: "add needs label and url." }
    if (input.op === "remove" && !label && !url) return { ok: false, error: "remove needs the link's url (or its label)." }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    const before = deps.about(space)
    let links: SpaceLink[]
    let summary: string
    if (input.op === "add") {
      const url0 = url as string
      const label0 = label as string
      if (before.links.some((one) => one.url === url0)) return { ok: false, error: `${space.label} already has a link to ${url0}.` }
      if (before.links.length >= MAX_LINKS) return { ok: false, error: `${space.label} already has ${MAX_LINKS} links. Remove one first.` }
      links = [...before.links, { label: label0, url: url0 }]
      summary = `added link ${label0}`
    } else {
      const byUrl = url ? before.links.filter((one) => one.url === url) : []
      const matches = byUrl.length > 0 ? byUrl : before.links.filter((one) => label !== null && one.label.toLowerCase() === label.toLowerCase())
      if (matches.length === 0) return { ok: false, error: `No such link in ${space.label}. Links: ${before.links.map((one) => `${one.label} (${one.url})`).join(", ") || "none"}.` }
      if (matches.length > 1) return { ok: false, error: `${matches.length} links match; give the url of the one to remove.` }
      const gone = matches[0] as SpaceLink
      links = before.links.filter((one) => one !== gone)
      summary = `removed link ${gone.label}`
    }
    const done = await route("PUT", `/api/spaces/${enc(space.id)}/about`, { topic: before.topic, links })
    if (done.status !== 204) return { ok: false, error: routeErrorText(done.status, done.body) }
    const undo = input.op === "add" ? `space_link remove ${url as string} in ${space.label}` : `space_link add ${before.links.find((one) => !links.includes(one))?.url ?? ""} in ${space.label}`
    await structural.made(snapshot, { tool: "space_link", targets: [spaceTarget(space)], summary: `${space.label}: ${summary}`, result: "set", undo }, { workspaceId: space.id, text: `${summary}.` })
    return { ok: true, text: `${summary[0]?.toUpperCase() ?? ""}${summary.slice(1)} on ${space.label}; ${links.length} link${links.length === 1 ? "" : "s"} now.` }
  }

  // A deletion: only after the owner picked its card, never while an agent there is running, clean worktrees only.
  const deleteSpace = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const found = findSpace(snapshot, desk(), input.space)
    if (!found.ok) return found
    const { space } = found
    const inSpace = snapshot.agents.filter((agent) => agent.workspaceId === space.id)
    const checked = await route("GET", `/api/spaces/${enc(space.id)}/worktrees`, null)
    const infos = checked.status === 200 && isRecord(checked.body) && Array.isArray(checked.body.worktrees) ? (checked.body.worktrees as WorktreeInfo[]) : null
    if (infos === null) return { ok: false, error: "Could not check the worktrees, so nothing was deleted. Tell the owner." }
    const plan = planDeletion(inSpace.map((agent) => ({ name: agent.name, mine: deps.isMine(agent), idle: deps.isIdle?.(agent) ?? false })), infos)
    if (input.preview === true) {
      const state = plan.busy.length > 0 ? ` Not possible now: ${busyText(space.label, plan.busy)}` : ""
      return { ok: true, text: `${deletionText(space.label, plan)}${state} ${deps.deletes?.allowed(space.id) === true ? "The owner already picked its card." : "It needs the owner's card first."}` }
    }
    if (plan.busy.length > 0) return { ok: false, error: busyText(space.label, plan.busy) }
    const deletes = deps.deletes
    if (deletes?.allowed(space.id) !== true) return { ok: false, error: deleteNeedsOwner(space.label) }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    // Used up in one step before anything awaits: a second call can't share it.
    if (!deletes.take(space.id)) return { ok: false, error: deleteNeedsOwner(space.label) }
    // The owner's own delete route, which decides again on its fresh snapshot (an agent that woke meanwhile refuses it).
    const done = await route("DELETE", `/api/spaces/${enc(space.id)}`, { confirmName: space.label })
    if (done.status !== 204) {
      // Nothing was deleted, so the owner's pick stays.
      deletes.allow(space.id)
      if (done.status === 409 && isRecord(done.body) && done.body.error === "agents_running") {
        const names = Array.isArray(done.body.agents) ? done.body.agents.filter((name): name is string => typeof name === "string") : []
        return { ok: false, error: busyText(space.label, names) }
      }
      return { ok: false, error: routeErrorText(done.status, done.body) }
    }
    const text = deletionText(space.label, plan, true)
    await structural.made(snapshot, { tool: "delete_space", targets: [spaceTarget(space)], summary: text, result: "deleted", undo: "none: the owner makes the space again; its history stays and kept worktrees are still on disk" }, null)
    return { ok: true, text }
  }

  const findGroup = (snapshot: EngineSnapshot, name: string): SpaceGroup | undefined => {
    const wanted = name.toLowerCase()
    return deps.groups(snapshot).find((group) => group.id === name || group.name.toLowerCase() === wanted)
  }

  const group = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const op = GROUP_OPS.find((candidate) => candidate === input.op) as GroupOp | undefined
    if (op === undefined) return { ok: false, error: `op: one of ${GROUP_OPS.join(", ")}.` }
    const name = text(input.group, NAME_MAX)
    if (!name) return { ok: false, error: "group: the group's name." }
    const spaceArg = input.space
    const space = spaceArg === undefined || spaceArg === null || spaceArg === "" ? null : findSpace(snapshot, desk(), spaceArg)
    if (space !== null && !space.ok) return space
    const existing = op === "create" ? undefined : findGroup(snapshot, name)
    if (op !== "create" && existing === undefined) return { ok: false, error: `No group "${name}". Groups: ${deps.groups(snapshot).map((one) => one.name).join(", ") || "none"}.` }
    const newName = text(input.name, NAME_MAX)
    if (op === "rename" && !newName) return { ok: false, error: "name: the group's new name." }
    if (op === "move" && space === null) return { ok: false, error: "space: the space to put in the group." }
    const place = input.place
    if (op === "place" && place !== "up" && place !== "down") return { ok: false, error: 'place: "up" or "down".' }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }

    const fail = (done: { status: number; body: unknown }): ChangeResult => ({ ok: false, error: routeErrorText(done.status, done.body) })
    const log = async (summary: string, undo: string, target: EngineSpace | null): Promise<ChangeResult> => {
      await structural.made(snapshot, { tool: "group", targets: target === null ? [] : [spaceTarget(target)], summary, result: op === "delete" ? "deleted" : "done", undo }, target === null ? null : { workspaceId: target.id, text: summary })
      return { ok: true, text: `${summary}.` }
    }
    const into = async (groupId: string, target: EngineSpace): Promise<{ status: number; body: unknown }> => route("PUT", `/api/spaces/${enc(target.id)}/group`, { groupId })

    if (op === "create") {
      const made = await route("POST", "/api/groups", { name, emoji: "" })
      const id = made.status === 201 && isRecord(made.body) && typeof made.body.id === "string" ? made.body.id : null
      if (id === null) return fail(made)
      if (space !== null && space.ok) {
        const moved = await into(id, space.space)
        if (moved.status !== 204) return { ok: false, error: `Made group ${name}, but ${space.space.label} is not in it: ${routeErrorText(moved.status, moved.body)}` }
        return log(`Made group ${name} with ${space.space.label}`, `group delete ${name}`, space.space)
      }
      return log(`Made group ${name}`, `group delete ${name}`, null)
    }
    const found = existing as SpaceGroup
    const url = `/api/groups/${enc(found.id)}`
    if (op === "rename") {
      const done = await route("PATCH", url, { name: newName })
      return done.status === 204 ? log(`Renamed group ${found.name} to ${newName}`, `group rename ${newName} name ${found.name}`, null) : fail(done)
    }
    if (op === "move" && space !== null && space.ok) {
      const from = deps.groups(snapshot).find((one) => one.spaceIds.includes(space.space.id))
      const done = await into(found.id, space.space)
      return done.status === 204 ? log(`Put ${space.space.label} in group ${found.name}`, from ? `group move ${from.name} space ${space.space.label}` : `drag ${space.space.label} out of ${found.name}`, space.space) : fail(done)
    }
    if (op === "place") {
      const done = await route("PATCH", url, { move: place })
      return done.status === 204 ? log(`Moved group ${found.name} ${String(place)}`, `group place ${found.name} ${place === "up" ? "down" : "up"}`, null) : fail(done)
    }
    // Its spaces stay, ungrouped.
    const done = await route("DELETE", url, {})
    const members = snapshot.spaces.filter((one) => found.spaceIds.includes(one.id)).map((one) => one.label)
    return done.status === 204 ? log(`Deleted group ${found.name}; its spaces stay${members.length === 0 ? "" : ` (${members.join(", ")})`}`, `group create ${found.name}, then move its spaces back`, null) : fail(done)
  }

  // The clone, then the attach as the owner's route does it (a fresh snapshot under the guard); then the lead is told.
  const cloneInBackground = async (bg: NonNullable<LeadSpacesDeps["background"]>, spec: RepoSpec, snapshot: EngineSnapshot, space: { id: string; label: string }): Promise<void> => {
    const repo = `${spec.org}/${spec.repo}`
    let note: string
    try {
      const cloned = await bg.clone(spec)
      if (!cloned.ok) {
        note = cloned.error === "cloning" ? `Cloning ${repo} did not start: it is already being cloned elsewhere.` : `Cloning ${repo} failed: ${cloned.stderr !== undefined ? cloneFailureText(cloned.stderr) : routeErrorText(502, { error: cloned.error })}`
      } else {
        const done = await route("POST", `/api/spaces/${enc(space.id)}/repos`, { repo })
        if (done.status === 200 || done.status === 201) {
          if (done.status === 201) await structural.made(snapshot, { tool: "attach_repo", targets: [spaceTarget(space)], summary: `Attached ${repo} to ${space.label}`, result: "attached", undo: `detach_repo ${space.label} ${repo}` }, { workspaceId: space.id, text: `attached ${repo}; new agents get a worktree in it.` })
          note = `Cloned ${repo} and attached it to ${space.label}.`
        } else {
          note = `Cloned ${repo} but could not attach it to ${space.label}: ${routeErrorText(done.status, done.body)}`
        }
      }
    } catch {
      note = `Cloning ${repo} failed: git failed.`
    }
    // The attempt is over: the owner's approval is used up and the repo can be cloned again.
    bg.jobs.finish(repo)
    deps.clones?.take(repo)
    bg.notice(note)
  }

  // new: true. An empty local repo (git init and an empty first commit) in Got6's folder, attached through the owner's
  // route. Nothing outside Got6's folder is touched and nothing is cloned, so no card; an existing repo goes on Decisions.
  const createRepo = async (name: unknown, snapshot: EngineSnapshot, space: EngineSpace): Promise<ChangeResult> => {
    if (typeof name !== "string" || name.trim() === "") return { ok: false, error: "repo: a short name for the new repo." }
    if (deps.repoSpace !== undefined && (await deps.repoSpace(space).catch(() => false))) return { ok: false, error: `${space.label} is a repo space: a new repo goes only in a plain-folder space.` }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    const done = await route("POST", `/api/spaces/${enc(space.id)}/repos/new`, { name: name.trim() })
    if (done.status === 409 && isRecord(done.body) && done.body.error === "exists_repo") return { ok: false, error: `A repo is already at ${typeof done.body.path === "string" ? done.body.path : "that name"}. ${DECISIONS_LOCAL_REPO}` }
    if (done.status !== 201 && done.status !== 200) return { ok: false, error: routeErrorText(done.status, done.body) }
    const made = isRecord(done.body) && typeof done.body.name === "string" ? done.body.name : name.trim()
    const path = isRecord(done.body) && typeof done.body.path === "string" ? done.body.path : ""
    await structural.made(snapshot, { tool: "attach_repo", targets: [spaceTarget(space)], summary: `Created repo ${made} and attached it to ${space.label}`, result: "attached", undo: `detach_repo ${space.label} ${made}` }, { workspaceId: space.id, text: `created repo ${made}; new agents get a worktree in it.` })
    return { ok: true, text: `Created repo ${made}${path === "" ? "" : ` at ${path}`} (empty first commit) and attached it to ${space.label}.` }
  }

  // Only a GitHub org/repo, cloned into Got6's folder; a local path goes on Decisions.
  const attachRepo = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const found = findSpace(snapshot, desk(), input.space)
    if (!found.ok) return found
    const { space } = found
    if (input.new === true) return createRepo(input.repo, snapshot, space)
    if (typeof input.repo !== "string" || input.repo.trim() === "") return { ok: false, error: "repo: a GitHub org/repo." }
    const spec = parseRepoSpec(input.repo)
    if (spec === null) return { ok: false, error: DECISIONS_LOCAL_REPO }
    const repo = `${spec.org}/${spec.repo}`
    if (deps.repoSpace !== undefined && (await deps.repoSpace(space).catch(() => false))) return { ok: false, error: repoSpaceNeedsOwner(space.label, repo) }
    const bg = deps.background
    if (bg?.jobs.running(repo) === true) return { ok: true, text: `Already cloning ${repo}.` }
    // Already on disk: attaching only reuses it, so no card is needed.
    const onDisk = bg !== undefined && (await bg.present(spec).catch(() => false))
    if (!onDisk && deps.clones?.allowed(repo) !== true) return { ok: false, error: cloneNeedsOwner(repo) }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    // Not there yet: clone in the background. The approval is kept until that attempt ends.
    if (bg !== undefined && !onDisk) {
      // Checked again after the await; the start is in one step, so two calls never both clone.
      if (deps.clones?.allowed(repo) !== true) return { ok: false, error: cloneNeedsOwner(repo) }
      if (!bg.jobs.start(repo, space.id)) return { ok: true, text: `Already cloning ${repo}.` }
      void cloneInBackground(bg, spec, snapshot, space)
      return { ok: true, text: `Cloning ${repo}… I'll tell you when it's done.` }
    }
    if (!onDisk && deps.clones?.take(repo) !== true) return { ok: false, error: cloneNeedsOwner(repo) }
    const done = await route("POST", `/api/spaces/${enc(space.id)}/repos`, { repo })
    if (done.status === 200) return { ok: true, text: `${repo} is already attached to ${space.label}.` }
    if (done.status !== 201) return { ok: false, error: routeErrorText(done.status, done.body) }
    await structural.made(snapshot, { tool: "attach_repo", targets: [spaceTarget(space)], summary: `Attached ${repo} to ${space.label}`, result: "attached", undo: `detach_repo ${space.label} ${repo}` }, { workspaceId: space.id, text: `attached ${repo}; new agents get a worktree in it.` })
    return { ok: true, text: `Attached ${repo} to ${space.label}.` }
  }

  // Never past live worktrees: those go on Decisions.
  const detachRepo = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const found = findSpace(snapshot, desk(), input.space)
    if (!found.ok) return found
    const { space } = found
    if (typeof input.repo !== "string" || input.repo.trim() === "") return { ok: false, error: "repo: its name, org/repo or path." }
    const wanted = input.repo.trim().toLowerCase()
    const attached = deps.attached(space.id)
    const repo = attached.find((one) => one.id === input.repo || one.name.toLowerCase() === wanted || one.github?.toLowerCase() === wanted || one.path.toLowerCase() === wanted)
    if (!repo) return { ok: false, error: `No repo "${input.repo.trim()}" in ${space.label}. Attached: ${attached.map((one) => one.github ?? one.name).join(", ") || "none"}.` }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    const done = await route("DELETE", `/api/spaces/${enc(space.id)}/repos/${enc(repo.id)}`, {})
    if (done.status === 409 && isRecord(done.body) && done.body.error === "in_use") {
      const users = Array.isArray(done.body.agents) ? done.body.agents.filter((name): name is string => typeof name === "string") : []
      return { ok: false, error: `${users.join(", ") || "Agents"} still have worktrees in ${repo.name}: put it on Decisions.` }
    }
    if (done.status !== 204) return { ok: false, error: routeErrorText(done.status, done.body) }
    const undo = repo.github !== undefined ? `attach_repo ${space.label} ${repo.github}` : `attach ${repo.path} again (the owner's call)`
    await structural.made(snapshot, { tool: "detach_repo", targets: [spaceTarget(space)], summary: `Detached ${repo.github ?? repo.name} from ${space.label}`, result: "detached", undo }, { workspaceId: space.id, text: `detached ${repo.github ?? repo.name}.` })
    return { ok: true, text: `Detached ${repo.github ?? repo.name} from ${space.label}.` }
  }

  return { createSpace, rename, setAbout, spaceLink, deleteSpace, group, attachRepo, detachRepo }
}
