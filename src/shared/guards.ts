import { parseAttachedFiles } from "./attachedFiles.js"
import { LEAD_REACTION_EMOJIS, REACTION_EMOJIS, type LeadReaction, type LeadReactionEmoji, type StoredLeadReaction, type Agent, type AccountUsage, type AgentFolder, type AgentPr,type AgentStatus, type AgentUsage, type LimitWindow, type UsageAlert, type UsageLimits, type AppState, type HistoryStarts, type Message, type MessagePage, type ModelOption, type Note, type Reaction, type ReactionEmoji, type Space, type StoredPickup, type StoredReaction, type TranscriptItem } from "./types.js"
import { isRecordCheck } from "./recordCheck.js"
import { isAvatarChoice } from "./avatars.js"
import { isGot6NoteKind } from "./got6Notes.js"
import { parseImageIds } from "./imageId.js"
import { parsePastedRanges } from "./pastedText.js"
import { isPrUrl } from "./prUrl.js"
import type { SpaceGroup } from "./spaceGroups.js"

const STATUSES: readonly AgentStatus[] = ["idle", "working", "blocked", "done", "unknown"]

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function allStrings(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((key) => typeof value[key] === "string")
}

function isOptionalId(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string"
}

export function isMessage(value: unknown): value is Message {
  if (!isRecord(value)) return false
  if (!allStrings(value, ["id", "workspaceId", "paneId", "agentName", "agentType", "at"])) return false
  switch (value.kind) {
    case "prompt":
      return typeof value.text === "string" && typeof value.queued === "boolean" && isOptionalId(value.replyTo) && (value.standup === undefined || typeof value.standup === "boolean") && (value.images === undefined || parseImageIds(value.images) !== null) && parseAttachedFiles(value.files, value.images as string[] | undefined) !== null && (value.command === undefined || typeof value.command === "boolean") && (value.lead === undefined || typeof value.lead === "string") && (value.pastes === undefined || parsePastedRanges(value.pastes, value.text.length) !== null) && (value.source === undefined || value.source === "got6") && (value.noteKind === undefined || isGot6NoteKind(value.noteKind)) && (value.ownerText === undefined || typeof value.ownerText === "string") && (value.line === undefined || typeof value.line === "string") && (value.talk === undefined || typeof value.talk === "boolean") && (value.device === undefined || typeof value.device === "string") && (value.pickup === undefined || typeof value.pickup === "boolean") && (value.taken === undefined || typeof value.taken === "boolean")
    case "reply":
      return typeof value.text === "string" && typeof value.transcriptPath === "string" && isOptionalId(value.replyTo) && isOptionalId(value.sessionId) && (value.interim === undefined || typeof value.interim === "boolean") && isOptionalId(value.activity) && (value.quiet === undefined || typeof value.quiet === "boolean") && (value.heard === undefined || typeof value.heard === "string") && (value.spaces === undefined || (Array.isArray(value.spaces) && value.spaces.every((id) => typeof id === "string"))) && (value.checked === undefined || isRecordCheck(value.checked)) && (value.updated === undefined || (Array.isArray(value.updated) && value.updated.every((file) => typeof file === "string")))
    case "blocked":
      return true
    default:
      return false
  }
}

export function isStoredNote(value: unknown): value is Note {
  return isRecord(value) && value.kind === "note" && allStrings(value, ["id", "workspaceId", "paneId", "agentName", "text", "at"])
}

export function isReactionEmoji(value: unknown): value is ReactionEmoji {
  return REACTION_EMOJIS.some((emoji) => emoji === value)
}

function isReaction(value: unknown): value is Reaction {
  return isRecord(value) && allStrings(value, ["messageId", "at"]) && isReactionEmoji(value.emoji)
}

export function isLeadReactionEmoji(value: unknown): value is LeadReactionEmoji {
  return LEAD_REACTION_EMOJIS.some((emoji) => emoji === value)
}

function isLeadReaction(value: unknown): value is LeadReaction {
  return isRecord(value) && allStrings(value, ["messageId", "at"]) && isLeadReactionEmoji(value.emoji)
}

export function isStoredLeadReaction(value: unknown): value is StoredLeadReaction {
  return isRecord(value) && value.kind === "lead_reaction" && typeof value.id === "string" && isLeadReaction(value)
}

export function isStoredPickup(value: unknown): value is StoredPickup {
  return isRecord(value) && value.kind === "pickup" && allStrings(value, ["id", "messageId", "at"])
}

export function isStoredReaction(value: unknown): value is StoredReaction {
  return isRecord(value) && value.kind === "reaction" && typeof value.id === "string" && isReaction(value)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string"
}

function isSpaceLink(value: unknown): boolean {
  return isRecord(value) && allStrings(value, ["label", "url"])
}

function isAutoLinkView(value: unknown): boolean {
  return isRecord(value) && allStrings(value, ["id", "label", "url", "by", "paneId", "messageId", "at"])
}

function isTopicVersion(value: unknown): boolean {
  return isRecord(value) && allStrings(value, ["text", "by", "at"])
}

function isOptionalList(value: unknown, check: (item: unknown) => boolean): boolean {
  return value === undefined || (Array.isArray(value) && value.every(check))
}

function isSpace(value: unknown): value is Space {
  return (
    isRecord(value) &&
    allStrings(value, ["id", "label", "topic"]) &&
    isNullableString(value.homeFolder) &&
    isNullableString(value.homeLabel) &&
    Array.isArray(value.links) &&
    value.links.every(isSpaceLink) &&
    isOptionalList(value.autoLinks, isAutoLinkView) &&
    isOptionalList(value.moreLinks, isAutoLinkView) &&
    (value.topicAutoAt === undefined || typeof value.topicAutoAt === "string") &&
    isOptionalList(value.topicHistory, isTopicVersion) &&
    (value.emoji === undefined || typeof value.emoji === "string") &&
    (value.managed === undefined || typeof value.managed === "boolean")
  )
}

function isSpaceGroup(value: unknown): value is SpaceGroup {
  return (
    isRecord(value) &&
    allStrings(value, ["id", "name", "emoji"]) &&
    typeof value.collapsed === "boolean" &&
    Array.isArray(value.spaceIds) &&
    value.spaceIds.every((id) => typeof id === "string")
  )
}

function isAgentStatus(value: unknown): value is AgentStatus {
  return STATUSES.some((status) => status === value)
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || typeof value === "number"
}

function isAgentUsage(value: unknown): value is AgentUsage {
  return (
    isRecord(value) &&
    isNullableNumber(value.contextPercent) &&
    isNullableNumber(value.contextSize) &&
    isNullableNumber(value.contextCompactAt) &&
    typeof value.at === "number"
  )
}

function isLimitWindow(value: unknown): value is LimitWindow {
  return isRecord(value) && typeof value.percent === "number" && typeof value.resetsAt === "number"
}

function isUsageLimits(value: unknown): value is UsageLimits {
  return (
    isRecord(value) &&
    (value.fiveHour === null || isLimitWindow(value.fiveHour)) &&
    (value.sevenDay === null || isLimitWindow(value.sevenDay)) &&
    typeof value.at === "number" &&
    (value.owner === null || typeof value.owner === "string")
  )
}

function isAccountUsage(value: unknown): value is AccountUsage {
  return isRecord(value) && isUsageLimits(value) && (value.problem === null || typeof value.problem === "string")
}

function isUsageAlert(value: unknown): value is UsageAlert {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.threshold !== "number" || typeof value.at !== "number") return false
  if (value.kind === "context") return allStrings(value, ["paneId", "workspaceId", "agentName"])
  return value.kind === "limit" && (value.window === "fiveHour" || value.window === "sevenDay")
}

function isAgentFolder(value: unknown): value is AgentFolder {
  return isRecord(value) && typeof value.repo === "string" && (value.branch === null || typeof value.branch === "string") && typeof value.isWorktree === "boolean"
}

function isAgentPr(value: unknown): value is AgentPr {
  return isRecord(value) && Number.isInteger(value.number) && typeof value.title === "string" && typeof value.url === "string" && isPrUrl(value.url) && typeof value.isDraft === "boolean"
}

function isAgent(value: unknown): value is Agent {
  return (
    isRecord(value) &&
    allStrings(value, ["paneId", "tabId", "workspaceId", "name", "agentType", "cwd"]) &&
    isAgentStatus(value.status) &&
    (value.sessionId === null || typeof value.sessionId === "string") &&
    typeof value.managed === "boolean" &&
    typeof value.gone === "boolean" &&
    Array.isArray(value.subagents) &&
    value.subagents.every((type) => typeof type === "string") &&
    (value.usage === null || isAgentUsage(value.usage)) &&
    typeof value.delegate === "boolean" &&
    isNullableString(value.model) &&
    (value.effort === undefined || isNullableString(value.effort)) &&
    (value.avatar === null || isAvatarChoice(value.avatar)) &&
    (value.folder === undefined || value.folder === null || isAgentFolder(value.folder)) &&
    (value.pr === undefined || value.pr === null || isAgentPr(value.pr))
  )
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "string")
}

function isCountRecord(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "number" && Number.isInteger(entry) && entry >= 0)
}

function isHistoryStarts(value: unknown): value is HistoryStarts {
  return isRecord(value) && (value.all === null || typeof value.all === "string") && isStringRecord(value.spaces)
}

export function isMessagePage(value: unknown): value is MessagePage {
  return isRecord(value) && Array.isArray(value.messages) && value.messages.every(isMessage) && typeof value.more === "boolean"
}

export function isAppState(value: unknown): value is AppState {
  return (
    isRecord(value) &&
    typeof value.engineUp === "boolean" &&
    (value.onHost === undefined || typeof value.onHost === "boolean") &&
    Array.isArray(value.spaces) &&
    value.spaces.every(isSpace) &&
    Array.isArray(value.agents) &&
    value.agents.every(isAgent) &&
    Array.isArray(value.messages) &&
    value.messages.every(isMessage) &&
    isCountRecord(value.unread) &&
    isStringRecord(value.readState) &&
    (value.readCutoff === null || typeof value.readCutoff === "string") &&
    isHistoryStarts(value.history) &&
    Array.isArray(value.reactions) &&
    value.reactions.every(isReaction) &&
    Array.isArray(value.leadReactions) &&
    value.leadReactions.every(isLeadReaction) &&
    isRecord(value.me) &&
    typeof value.me.displayName === "string" &&
    (value.me.avatar === null || isAvatarChoice(value.me.avatar)) &&
    Array.isArray(value.accounts) &&
    value.accounts.every(isAccountUsage) &&
    Array.isArray(value.alerts) &&
    value.alerts.every(isUsageAlert) &&
    isRecord(value.models) &&
    Object.values(value.models).every((list) => Array.isArray(list) && list.every(isModelOption)) &&
    (value.efforts === undefined || (isRecord(value.efforts) && Object.values(value.efforts).every((list) => Array.isArray(list) && list.every(isModelOption)))) &&
    isRecord(value.kinds) &&
    Object.values(value.kinds).every((label) => typeof label === "string") &&
    Array.isArray(value.notes) &&
    value.notes.every(isStoredNote) &&
    Array.isArray(value.groups) &&
    value.groups.every(isSpaceGroup) &&
    (value.prsNeedSignIn === undefined || typeof value.prsNeedSignIn === "boolean")
  )
}

function isModelOption(value: unknown): value is ModelOption {
  return isRecord(value) && allStrings(value, ["id", "label"])
}


export function isTranscriptItem(value: unknown): value is TranscriptItem {
  return (
    isRecord(value) &&
    (value.role === "user" || value.role === "assistant" || value.role === "tool") &&
    typeof value.text === "string"
  )
}
