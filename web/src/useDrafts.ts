import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react"
import type { AppState } from "../../src/shared/types.js"
import { clearOnSaved, draftForSend, draftKeys, pruneDrafts, pruneReplyTargets, reopensComposer, type ReplyTargets, type SendPhase } from "./drafts.js"

export interface Drafts {
  draftOf: (spaceId: string) => string
  saveDraft: (spaceId: string, text: string) => void
  onDraftSend: (spaceId: string, sent: string, phase: SendPhase, stillOpen: boolean) => void
  // Bumped to reopen the box with its stored draft.
  composerEpoch: number
  renameDraftOf: (spaceId: string) => string | null
  saveRenameDraft: (spaceId: string, draft: string | null) => void
  agentRenameDraftOf: (paneId: string) => string | null
  saveAgentRenameDraft: (paneId: string, draft: string | null) => void
  // A rename's result: success clears its field text even if the field is gone.
  renameSaved: (spaceId: string, ok: boolean) => void
  agentRenameSaved: (paneId: string, ok: boolean) => void
  replyTargets: ReplyTargets
  setReplyTargets: Dispatch<SetStateAction<ReplyTargets>>
}

// Typed text per channel, space name and agent name; kept while their views are closed.
// openKeys: the draft keys of the boxes on screen (see openComposerKeys).
// store: a map that outlives the app (a device page's kept text); otherwise the drafts live with the app.
export function useDrafts(state: AppState | null, openKeys: RefObject<readonly string[]>, store?: Map<string, string>): Drafts {
  const drafts = useRef(store ?? new Map<string, string>())
  const renameDrafts = useRef(new Map<string, string>())
  const agentRenameDrafts = useRef(new Map<string, string>())
  const [composerEpoch, setComposerEpoch] = useState(0)
  const [replyTargets, setReplyTargets] = useState<ReplyTargets>({})

  const saveDraft = useCallback((spaceId: string, text: string) => {
    if (text === "") drafts.current.delete(spaceId)
    else drafts.current.set(spaceId, text)
  }, [])
  const saveRenameDraft = useCallback((spaceId: string, draft: string | null) => {
    if (draft === null) renameDrafts.current.delete(spaceId)
    else renameDrafts.current.set(spaceId, draft)
  }, [])
  const saveAgentRenameDraft = useCallback((paneId: string, draft: string | null) => {
    if (draft === null) agentRenameDrafts.current.delete(paneId)
    else agentRenameDrafts.current.set(paneId, draft)
  }, [])
  const onDraftSend = useCallback(
    (spaceId: string, sent: string, phase: SendPhase, stillOpen: boolean) => {
      saveDraft(spaceId, draftForSend(drafts.current.get(spaceId) ?? "", sent, phase))
      // A box opened during the send shows the text it got back.
      if (reopensComposer(spaceId, phase, stillOpen, openKeys.current)) setComposerEpoch((epoch) => epoch + 1)
    },
    [saveDraft, openKeys],
  )

  useEffect(() => {
    if (!state?.engineUp) return
    const liveIds = state.spaces.map((space) => space.id)
    const livePanes = state.agents.filter((agent) => !agent.gone).map((agent) => agent.paneId)
    pruneDrafts(drafts.current, draftKeys(liveIds, livePanes))
    pruneDrafts(renameDrafts.current, liveIds)
    pruneDrafts(agentRenameDrafts.current, livePanes)
    setReplyTargets((targets) => (Object.keys(targets).every((id) => liveIds.includes(id)) ? targets : pruneReplyTargets(targets, liveIds)))
  }, [state])

  const draftOf = useCallback((spaceId: string) => drafts.current.get(spaceId) ?? "", [])
  const renameDraftOf = useCallback((spaceId: string) => renameDrafts.current.get(spaceId) ?? null, [])
  const agentRenameDraftOf = useCallback((paneId: string) => agentRenameDrafts.current.get(paneId) ?? null, [])

  const renameSaved = useCallback((spaceId: string, ok: boolean) => clearOnSaved(renameDrafts.current, spaceId, ok), [])
  const agentRenameSaved = useCallback((paneId: string, ok: boolean) => clearOnSaved(agentRenameDrafts.current, paneId, ok), [])

  return {
    renameSaved,
    agentRenameSaved,
    draftOf,
    saveDraft,
    onDraftSend,
    composerEpoch,
    renameDraftOf,
    saveRenameDraft,
    agentRenameDraftOf,
    saveAgentRenameDraft,
    replyTargets,
    setReplyTargets,
  }
}
