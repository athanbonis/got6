import { isRecord } from "../../src/shared/guards.js"
import { shortCommand } from "../../src/shared/shortCommand.js"
import { durationWords } from "./format.js"

export interface LeftoverItem {
  pid: number
  startMs: number
  command: string
  folder: string
  ports: number[]
  agentId: string
  agentName: string
  firstSeen: number
  kept: boolean
  notice: string | null
  keepable: boolean
}

export interface LeftoverList {
  running: LeftoverItem[]
  orphans: LeftoverItem[]
}

function isItem(value: unknown): value is LeftoverItem {
  return isRecord(value) && typeof value.pid === "number" && typeof value.startMs === "number" && typeof value.command === "string" && Array.isArray(value.ports) && typeof value.agentName === "string" && typeof value.agentId === "string" && typeof value.firstSeen === "number" && typeof value.kept === "boolean" && (value.notice === null || typeof value.notice === "string") && typeof value.keepable === "boolean" && typeof value.folder === "string"
}

export function readLeftovers(body: unknown): LeftoverList | null {
  if (!isRecord(body) || !Array.isArray(body.running) || !Array.isArray(body.orphans)) return null
  return body.running.every(isItem) && body.orphans.every(isItem) ? { running: body.running, orphans: body.orphans } : null
}

export const itemKey = (item: { pid: number; startMs: number }): string => `${item.pid}:${item.startMs}`

// "vite :5173"
export function itemTitle(item: LeftoverItem): string {
  return [shortCommand(item.command), ...item.ports.map((port) => `:${port}`)].join(" ")
}

// Since it was first seen.
export function itemAge(item: LeftoverItem, now: number): string {
  return durationWords(Math.max(0, now - item.firstSeen))
}

// One group per agent, in the order they first appear.
export function byAgent(items: readonly LeftoverItem[]): { agentId: string; agentName: string; items: LeftoverItem[] }[] {
  const groups: { agentId: string; agentName: string; items: LeftoverItem[] }[] = []
  for (const item of items) {
    const group = groups.find((candidate) => candidate.agentId === item.agentId && candidate.agentName === item.agentName)
    if (group) group.items.push(item)
    else groups.push({ agentId: item.agentId, agentName: item.agentName, items: [item] })
  }
  return groups
}

// The confirm text for Stop all: exactly what will be stopped.
export function stopAllText(items: readonly LeftoverItem[]): string {
  return `Stop ${items.length} ${items.length === 1 ? "process" : "processes"}?\n${items.map((item) => `- ${itemTitle(item)} (${item.agentName})`).join("\n")}`
}

export function toggled(picked: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(picked)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}
