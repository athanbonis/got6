import { createContext, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react"
import type { Agent, Message } from "../../src/shared/types.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import type { SendResult } from "./api.js"
import type { SendPhase } from "./drafts.js"
import { reconcile, retryCommand, retryCommandAsk, savedDraft, shownDraft, type PendingStatus } from "./pendingSend.js"
import { pendingStore, type PendingEvent } from "./pendingStore.js"

// What the message box needs to make its send a bubble at once.
export interface OptimisticSend {
  begin: (input: { agent: Agent; typed: string; text: string; replyTo: string | null; images: readonly string[]; pastes: readonly PastedRange[] }) => string
  // The send's result: ok keeps the bubble until the server's message shows; a failure turns it into "Not sent".
  done: (key: string, result: SendResult) => void
  // The box puts an edited "Not sent" text back.
  listen: (listener: (event: PendingEvent) => void) => () => void
  // What the saved draft holds for what the box shows.
  saved: (shown: string) => string
}

export interface PendingView {
  views: ReadonlyMap<string, { key: string; status: PendingStatus }>
  retry: (key: string) => void
  edit: (key: string) => void
  dismiss: (key: string) => void
}

export const PendingViewContext = createContext<PendingView>({ views: new Map(), retry: () => undefined, edit: () => undefined, dismiss: () => undefined })

type SendFn = (paneId: string, text: string, replyTo: string | null, images: readonly string[], pastes: readonly PastedRange[]) => Promise<SendResult>

// One channel's sends that are not in its feed yet. messages: the feed with them added; aliases: keeps a row's key when the real message replaces its bubble.
export function usePendingSends(draftKey: string, messages: readonly Message[], onSend: SendFn, onDraftSend: (draftKey: string, sent: string, phase: SendPhase, stillOpen: boolean) => void, storedDraft: string) {
  const list = useSyncExternalStore(pendingStore.subscribe, pendingStore.snapshot)
  const mine = useMemo(() => list.filter((entry) => entry.draftKey === draftKey), [list, draftKey])
  const rec = useMemo(() => reconcile(mine, messages, pendingStore.aliasMap(), Date.now()), [mine, messages])
  useEffect(() => pendingStore.settle(rec.settled, rec.aliases), [rec])
  const latest = useRef(messages)
  latest.current = messages
  const answer = useRef({ onSend, onDraftSend })
  answer.current = { onSend, onDraftSend }

  const finish = useCallback((key: string, result: SendResult): void => {
    if (result.ok) pendingStore.confirm(key, result.id ?? null)
    else pendingStore.fail(key, result.error)
  }, [])

  const optimistic = useMemo<OptimisticSend>(
    () => ({
      begin: ({ agent, ...rest }) => pendingStore.begin({ draftKey, agent, ...rest, at: new Date().toISOString(), messages: latest.current }),
      done: finish,
      listen: (listener) => pendingStore.on(draftKey, listener),
      saved: (shown) => savedDraft(pendingStore.snapshot(), draftKey, shown),
    }),
    [draftKey, finish],
  )

  const retry = useCallback(
    (key: string): void => {
      const failed = pendingStore.find(key)
      if (failed === undefined || failed.status !== "failed") return
      // A command such as /clear changes the agent: replay it only when the owner says so.
      const command = retryCommand(failed.text)
      if (command !== null && !window.confirm(retryCommandAsk(command, failed.agentName))) return
      const entry = pendingStore.retry(key)
      if (entry === null) return
      void answer.current.onSend(entry.paneId, entry.text, entry.replyTo, entry.images, entry.pastes).then((result) => {
        finish(key, result)
        answer.current.onDraftSend(draftKey, entry.typed, "sent", true)
      })
    },
    [draftKey, finish],
  )

  const edit = useCallback((key: string): void => void pendingStore.edit(key), [])
  const dismiss = useCallback((key: string): void => void pendingStore.dismiss(key), [])
  const view = useMemo<PendingView>(() => ({ views: rec.views, retry, edit, dismiss }), [rec.views, retry, edit, dismiss])
  return { messages: rec.messages, aliases: rec.aliases, optimistic, view, shown: shownDraft(mine, draftKey, storedDraft) }
}
