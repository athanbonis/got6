import { isRecord } from "./guards.js"
import { MAX_TOPIC } from "./spaceAbout.js"

export type TopicAuthor = "owner" | "auto"

// One version of a space's topic: who wrote it and when (ISO).
export interface TopicVersion {
  text: string
  by: TopicAuthor
  at: string
}

export const MAX_TOPIC_HISTORY = 10

export function toTopicVersion(value: unknown): TopicVersion | null {
  if (!isRecord(value) || typeof value.text !== "string" || typeof value.at !== "string") return null
  if (value.text.length > MAX_TOPIC || !Number.isFinite(Date.parse(value.at)) || (value.by !== "owner" && value.by !== "auto")) return null
  return { text: value.text, by: value.by, at: value.at }
}

export function parseTopicHistory(value: unknown): TopicVersion[] {
  return Array.isArray(value) ? value.flatMap((item) => toTopicVersion(item) ?? []).slice(0, MAX_TOPIC_HISTORY) : []
}

// Newest first; an empty topic is not kept, nor the same text twice in a row.
export function pushVersion(history: readonly TopicVersion[], version: TopicVersion): TopicVersion[] {
  if (version.text === "" || history[0]?.text === version.text) return [...history]
  return [version, ...history].slice(0, MAX_TOPIC_HISTORY)
}

// The newest topic the owner wrote: the current one, or the latest in history.
export function ownerTopic(current: string, by: TopicAuthor, history: readonly TopicVersion[]): string {
  if (by === "owner") return current
  return history.find((version) => version.by === "owner")?.text ?? ""
}
