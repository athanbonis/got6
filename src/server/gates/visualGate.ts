import { realpath, stat } from "node:fs/promises"
import type { EngineSnapshot } from "../engine/engine.js"
import type { Message } from "../../shared/types.js"
import { decide, fixPrompt, isCurrent, NO_VIEW, viewOf, type VisualView } from "../../shared/visualHold.js"
import { htmlPathsIn } from "../../shared/visualPaths.js"
import { MAX_VISUAL_BYTES } from "../previews/htmlPreview.js"
import type { Allows } from "../previews/missingPath.js"
import type { PageChecker } from "./visualBrowser.js"
import type { VisualStore } from "./visualStore.js"

// Visual check gate. When a finished reply links an HTML page the owner may preview, the page is opened once in a browser and checked.
// Errors hold the link and the agent gets one fix request (once per agent and page); warnings never hold.
// A page that passes, or a newer version of it that passes, frees the link. Never sends anything but that one request.

export interface VisualGateDeps {
  store: VisualStore
  checker: PageChecker
  // The folders previews may come from, and the preview rule for a real path inside them.
  roots: () => string[]
  allowed: Allows
  // The lead desk's own chat is never checked.
  isLead: (workspaceId: string) => boolean
  // Types the fix request into the agent that linked the page, on a fresh snapshot under the shared guard, only when it is still the same session. False when it did not go out.
  sendFix: (paneId: string, sessionId: string | null, text: string) => Promise<boolean>
  now?: () => number
}

export interface VisualGate {
  replyStored(message: Message): Promise<void>
  view(file: string): Promise<VisualView>
}

type SnapshotAgent = EngineSnapshot["agents"][number]

// The fix request goes only to the same agent session that linked the page, found again on the fresh snapshot.
export async function sendToSame(fresh: EngineSnapshot, paneId: string, sessionId: string | null, send: (agent: SnapshotAgent) => Promise<{ ok: boolean }>): Promise<boolean> {
  const me = fresh.agents.find((candidate) => candidate.paneId === paneId)
  if (me === undefined || me.sessionId !== sessionId) return false
  return (await send(me)).ok
}

type Reply = Extract<Message, { kind: "reply" }>

export function createVisualGate(deps: VisualGateDeps): VisualGate {
  const now = deps.now ?? Date.now
  // A page being checked right now, by real path and modified time.
  const running = new Map<string, Promise<void>>()
  // Pages the browser could not check (none found, timeout): shown as "not checked" until a check works.
  const unchecked = new Set<string>()
  // Versions a chip look already tried and could not check, so a poll does not retry them.
  const tried = new Map<string, number>()

  const real = async (value: string): Promise<{ file: string; mtime: number } | null> => {
    const file = await realpath(value).catch(() => null)
    if (file === null) return null
    const info = await stat(file).catch(() => null)
    if (info === null || !info.isFile() || info.size > MAX_VISUAL_BYTES) return null
    return { file, mtime: Math.round(info.mtimeMs) }
  }

  // reply null: a look from the chip after the file changed; no fix request goes out from there.
  const checkPage = async (reply: Reply | null, file: string, mtime: number): Promise<void> => {
    const outcome = await deps.checker.check(file)
    const entry = decide(outcome, { mtime, now: now() })
    if (entry === null) {
      unchecked.add(file)
      return
    }
    unchecked.delete(file)
    if (reply !== null && entry.held && (await deps.store.claimFix(reply.paneId, file))) {
      const sent = await deps.sendFix(reply.paneId, reply.sessionId ?? null, fixPrompt(file, entry)).catch(() => false)
      if (sent) entry.fixing = true
      else await deps.store.releaseFix(reply.paneId, file)
    }
    await deps.store.put(file, entry)
  }

  return {
    async replyStored(message) {
      if (message.kind !== "reply" || message.interim === true || message.quiet === true || deps.isLead(message.workspaceId)) return
      const paths = htmlPathsIn(message.text)
      if (paths.length === 0) return
      const roots = deps.roots()
      for (const value of paths) {
        const found = await real(value)
        if (found === null || !(await deps.allowed(found.file, roots))) continue
        const known = deps.store.get(found.file)
        if (known !== null && isCurrent(known, found.mtime)) continue
        const key = `${found.file}@${found.mtime}`
        const live = running.get(key)
        if (live !== undefined) {
          await live
          continue
        }
        const job = checkPage(message, found.file, found.mtime).finally(() => running.delete(key))
        running.set(key, job)
        await job
      }
    },

    async view(value) {
      const found = await real(value)
      if (found === null) return NO_VIEW
      const entry = deps.store.get(found.file)
      // A newer file, or one checked under older rules, is checked again once.
      if (entry !== null && !isCurrent(entry, found.mtime)) {
        const key = `${found.file}@${found.mtime}`
        if (running.has(key)) return { ...viewOf(entry), status: "checking" }
        if (tried.get(found.file) !== found.mtime) {
          tried.set(found.file, found.mtime)
          running.set(key, checkPage(null, found.file, found.mtime).catch(() => undefined).finally(() => running.delete(key)))
          return { ...viewOf(entry), status: "checking" }
        }
      }
      if (entry !== null) return viewOf(entry)
      return unchecked.has(found.file) ? { ...NO_VIEW, status: "not_checked" } : NO_VIEW
    },
  }
}
