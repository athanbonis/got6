// The names of Got6's MCP server and its tools. Here, low down, so the engine can allow them for a run without
// importing the tools themselves. Agent-neutral.
import type { PermissionMode } from "../../shared/permissionMode.js"

// The server's name in the agent's MCP config.
export const PERMISSION_MCP_SERVER = "got6"

// A tool of this server as Claude names it.
export function mcpToolName(tool: string): string {
  return `mcp__${PERMISSION_MCP_SERVER}__${tool}`
}

// Permission asks (permissions/permissionMcp.ts) and the worktree ask for folder agents.
export const PERMISSION_MCP_TOOL = "approve"
export const WORKTREE_MCP_TOOL = "worktree"

// Every agent's tools (agentTools/).
export const ASK_OWNER_TOOL = "ask_owner"
export const ATTACH_REPO_TOOL = "attach_repo"
export const RECORD_DECISION_TOOL = "record_decision"
export const REPORT_STEPS_TOOL = "report_steps"
// show_artifact (agentTools/artifactTools.ts): a drawn report, comparison, decision or plan from JSON. The lead has it too.
export const SHOW_ARTIFACT_TOOL = "show_artifact"
// report_gate (gates/gateTools.ts) is also every agent's, but only when the owner asked for a gate check.
export const REPORT_GATE_TOOL = "report_gate"

// save_notebook (agentTools/saveNotebookTool.ts): an agent of a kind that compacts mid-turn saves its notebook before it does.
// Not in PRE_ALLOWED_AGENT_TOOLS or AGENT_TOOL_NAMES: those reach every kind, this one only the kinds that need it.
export const SAVE_NOTEBOOK_TOOL = "save_notebook"

// PR and CI reads (agentTools/prTools.ts): one coded line each. The lead has pr_brief and ci_status; every other agent also has wait_for,
// which blocks up to WAIT_FOR_MAX_MINUTES (the lead uses follow_up_job instead, so its turn is never held).
export const PR_BRIEF_TOOL = "pr_brief"
export const CI_STATUS_TOOL = "ci_status"
export const WAIT_FOR_TOOL = "wait_for"
export const WAIT_FOR_MAX_MINUTES = 9

// Jira reads (connectors/jira/): read-only, and only listed while the owner has pasted a token. Every kind has them, the lead too.
export const JIRA_SEARCH_TOOL = "jira_search"
export const JIRA_ISSUE_TOOL = "jira_issue"
export const JIRA_MY_ISSUES_TOOL = "jira_my_issues"
export const JIRA_COMMENTS_TOOL = "jira_comments"
export const JIRA_TOOLS: readonly string[] = [JIRA_SEARCH_TOOL, JIRA_ISSUE_TOOL, JIRA_MY_ISSUES_TOOL, JIRA_COMMENTS_TOOL]
// Codex's own limit for one tool call (default 60 seconds) must outlast a full wait.
export const AGENT_TOOL_TIMEOUT_SEC = (WAIT_FOR_MAX_MINUTES + 1) * 60

// The agent tools an agent may call without an Allow / Deny card, the same for every kind that has them. The rest ask.
export const PRE_ALLOWED_AGENT_TOOLS: readonly string[] = [ASK_OWNER_TOOL, ATTACH_REPO_TOOL, RECORD_DECISION_TOOL, REPORT_STEPS_TOOL, SHOW_ARTIFACT_TOOL, PR_BRIEF_TOOL, CI_STATUS_TOOL, WAIT_FOR_TOOL, ...JIRA_TOOLS]
// Every tool an agent (never the lead) is shown on Got6's server.
export const AGENT_TOOL_NAMES: readonly string[] = [...PRE_ALLOWED_AGENT_TOOLS, REPORT_GATE_TOOL]

// The lead's tools (lead/leadTools.ts).
export const LEAD_STATUS_TOOL = "status"
export const LEAD_READ_REPLY_TOOL = "read_reply"
export const LEAD_DECIDE_TOOL = "decide"
export const LEAD_WITHDRAW_TOOL = "withdraw"
export const LEAD_SEND_TASK_TOOL = "send_task"
export const LEAD_ASK_REVIEW_TOOL = "ask_review"
export const LEAD_CANCEL_QUEUED_TOOL = "cancel_queued"
export const LEAD_START_AGENT_TOOL = "start_agent"
export const LEAD_END_AGENT_TOOL = "end_agent"
export const LEAD_READ_CONVERSATION_TOOL = "read_conversation"
export const LEAD_ANNOTATE_TOOL = "annotate"
export const LEAD_CREATE_SPACE_TOOL = "create_space"
export const LEAD_RENAME_TOOL = "rename"
export const LEAD_SET_SPACE_ABOUT_TOOL = "set_space_about"
export const LEAD_GROUP_TOOL = "group"
export const LEAD_AGENT_SETTING_TOOL = "agent_setting"
export const LEAD_ACKNOWLEDGE_TOOL = "acknowledge"
export const LEAD_ATTACH_REPO_TOOL = "attach_repo"
export const LEAD_DETACH_REPO_TOOL = "detach_repo"
export const LEAD_DRAFT_BUG_TOOL = "draft_bug_report"
export const LEAD_SPACE_LINK_TOOL = "space_link"
export const LEAD_DELETE_SPACE_TOOL = "delete_space"
export const LEAD_SCHEDULE_TOOL = "schedule_job"
export const LEAD_FOLLOW_UP_TOOL = "follow_up_job"
export const LEAD_SCHEDULED_JOBS_TOOL = "scheduled_jobs"
export const LEAD_SET_PLAN_TOOL = "set_plan"
export const LEAD_MAKE_THEME_TOOL = "make_theme"
export const LEAD_NOTE_STYLE_TOOL = "note_style"
export const LEAD_SET_OWNER_PROFILE_TOOL = "set_owner_profile"
export const LEAD_WRITE_NOTE_TOOL = "write_note"
export const LEAD_REACT_TOOL = "react"
// Plain-word search of the record: decisions, notes, notebook, memory and repos at a release (lead/recordSearch.ts). Every lead has it.
export const LEAD_SEARCH_RECORD_TOOL = "search_record"
// Restarts Got6 once every other agent and helper is idle (updates/selfUpdate.ts); force restarts at once.
export const LEAD_RESTART_TOOL = "restart_got6"
// The lead's read tool (lead/leadReadFile.ts), only for a lead whose kind has no file tool of its own (a held lead).
export const LEAD_READ_FILE_TOOL = "read_file"
// How such a lead finds files (lead/leadFindFiles.ts).
export const LEAD_LIST_FILES_TOOL = "list_files"
export const LEAD_SEARCH_FILES_TOOL = "search_files"
// The lead's command tool (lead/leadRunCommand.ts), only for a held lead, which has no shell. A card asks the owner, except for what lead/commandRules.ts lets through.
export const LEAD_RUN_COMMAND_TOOL = "run_command"
// The lead's web search (lead/leadWebSearch.ts), only for a held lead whose own web search is off. Every call asks the owner.
export const LEAD_WEB_SEARCH_TOOL = "web_search"
// How long one search may run.
export const LEAD_SEARCH_RUN_MS = 2 * 60_000
// How long the owner may take to answer a run_command card, and how long the command may run. Codex's own limit for a tool
// call must be longer than both (HELD_LEAD_TOOL_TIMEOUT_SEC), or Codex would give up on a call still waiting for an Allow.
export const LEAD_COMMAND_ASK_MS = 10 * 60_000
export const LEAD_COMMAND_RUN_MS = 2 * 60_000
export const LEAD_TOOL_NAMES: readonly string[] = [LEAD_STATUS_TOOL, LEAD_READ_REPLY_TOOL, LEAD_DECIDE_TOOL, LEAD_WITHDRAW_TOOL, LEAD_ANNOTATE_TOOL, LEAD_SEND_TASK_TOOL, LEAD_ASK_REVIEW_TOOL, LEAD_CANCEL_QUEUED_TOOL, LEAD_START_AGENT_TOOL, LEAD_END_AGENT_TOOL, LEAD_READ_CONVERSATION_TOOL, LEAD_CREATE_SPACE_TOOL, LEAD_RENAME_TOOL, LEAD_SET_SPACE_ABOUT_TOOL, LEAD_GROUP_TOOL, LEAD_AGENT_SETTING_TOOL, LEAD_ACKNOWLEDGE_TOOL, LEAD_ATTACH_REPO_TOOL, LEAD_DETACH_REPO_TOOL, LEAD_SPACE_LINK_TOOL, LEAD_DELETE_SPACE_TOOL, LEAD_DRAFT_BUG_TOOL, LEAD_SCHEDULE_TOOL, LEAD_FOLLOW_UP_TOOL, LEAD_SET_PLAN_TOOL, LEAD_MAKE_THEME_TOOL, LEAD_NOTE_STYLE_TOOL, LEAD_SET_OWNER_PROFILE_TOOL, LEAD_WRITE_NOTE_TOOL, LEAD_REACT_TOOL, LEAD_SEARCH_RECORD_TOOL, LEAD_RESTART_TOOL]

// What a held lead is shown on Got6's server, all pre-approved: the lead's tools, the file
// tools, run_command, and record_decision and save_notebook (agent tools the lead has too).
// Got6 alone decides on run_command (a card, or lead/commandRules.ts), so Codex's own approval is switched off for it like the rest.
export const HELD_LEAD_TOOL_NAMES: readonly string[] = [...LEAD_TOOL_NAMES, LEAD_READ_FILE_TOOL, LEAD_LIST_FILES_TOOL, LEAD_SEARCH_FILES_TOOL, LEAD_RUN_COMMAND_TOOL, RECORD_DECISION_TOOL, SHOW_ARTIFACT_TOOL, SAVE_NOTEBOOK_TOOL, PR_BRIEF_TOOL, CI_STATUS_TOOL, ...JIRA_TOOLS]
// In Auto a held lead has its own web search; in any other mode, or none known, it gets Got6's, which asks on a card.
export function heldLeadToolNames(mode: PermissionMode | null): readonly string[] {
  return mode === "auto" ? HELD_LEAD_TOOL_NAMES : [...HELD_LEAD_TOOL_NAMES, LEAD_WEB_SEARCH_TOOL]
}
// The time limit for any tool call of a held lead's server: the card's wait, the run and a minute to spare.
export const HELD_LEAD_TOOL_TIMEOUT_SEC = Math.ceil((LEAD_COMMAND_ASK_MS + LEAD_COMMAND_RUN_MS) / 1000) + 60
