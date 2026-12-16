import { isRecord } from "../../shared/guards.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { SAVE_NOTEBOOK_TOOL } from "../engine/toolNames.js"
import { notebookFromReply } from "../handover/handoverText.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { MAX_NOTEBOOK_LENGTH, NOTEBOOK_HEADINGS } from "../../shared/notebook.js"

// save_notebook: an agent saves its own notebook mid-turn, before its kind compacts the context (handover/compactionSave.ts).
// It writes the caller's notebook only, for the session running now. An empty text is refused and the old notebook stays.

export const NOTEBOOK_SAVED_TEXT = "Saved."
export const NOTEBOOK_SAVED_CUT_TEXT = "Saved, but it was too long, so Got6 cut it to fit. Keep it shorter next time."
export const NOTEBOOK_EMPTY_TEXT = "Nothing to save: the text is empty. Your old notebook is kept."
export const NOTEBOOK_UNSEEN_TEXT = "Got6 can't see you right now. Try again in a minute."
export const NOTEBOOK_GONE_TEXT = "This session has ended, so nothing was saved."

export interface SaveNotebookDeps {
  paneId: string
  snapshot: () => EngineSnapshot | null
  // Writes the notebook of the agent in that session and notes that it was saved; false when it could not be written.
  save: (paneId: string, sessionId: string, text: string) => Promise<boolean>
}

export function saveNotebookTool(deps: SaveNotebookDeps): McpTool {
  return {
    name: SAVE_NOTEBOOK_TOOL,
    description: `Saves your notebook, so a fresh you can carry on if your context is compacted. Got6 asks for it; call it only then. text: the whole notebook in markdown, under these headings: ${NOTEBOOK_HEADINGS}. At most ${MAX_NOTEBOOK_LENGTH / 1024} KB. It replaces the old one.`,
    inputSchema: { type: "object", properties: { text: { type: "string", description: "The whole notebook, in markdown." } }, required: ["text"] },
    call: async (args, context) => {
      const notebook = isRecord(args) && typeof args.text === "string" ? notebookFromReply(args.text) : null
      if (notebook === null) return { text: NOTEBOOK_EMPTY_TEXT, isError: true }
      const me = deps.snapshot()?.agents.find((candidate) => candidate.paneId === deps.paneId)
      if (me === undefined || me.sessionId === null) return { text: NOTEBOOK_UNSEEN_TEXT, isError: true }
      if (context?.sameRun?.() === false) return { text: NOTEBOOK_GONE_TEXT, isError: true }
      if (!(await deps.save(me.paneId, me.sessionId, notebook.text))) return { text: "The notebook could not be saved. Try once more.", isError: true }
      return { text: notebook.cut ? NOTEBOOK_SAVED_CUT_TEXT : NOTEBOOK_SAVED_TEXT, isError: false }
    },
  }
}
