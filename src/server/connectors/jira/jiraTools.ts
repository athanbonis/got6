import { isRecord } from "../../../shared/guards.js"
import { JIRA_COMMENTS_TOOL, JIRA_ISSUE_TOOL, JIRA_MY_ISSUES_TOOL, JIRA_SEARCH_TOOL } from "../../engine/toolNames.js"
import type { McpTool } from "../../permissions/permissionMcp.js"
import { ISSUE_KEY, MAX_RESULTS, type JiraClient } from "./jiraClient.js"
import { commentsText, issueText, searchText } from "./jiraText.js"

// Read-only Jira tools on Got6's own MCP server, so every engine has them. Agent-neutral. Compact text out, counts capped.

export const MY_OPEN_JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC"
const MAX_JQL = 2000

const refuse = (text: string): { text: string; isError: boolean } => ({ text, isError: true })
const answer = (text: string): { text: string; isError: boolean } => ({ text, isError: false })

function count(value: unknown): number | null {
  if (value === undefined) return MAX_RESULTS
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? Math.min(value, MAX_RESULTS) : null
}

const LIMIT = { type: "integer", minimum: 1, maximum: MAX_RESULTS, description: `How many, at most ${MAX_RESULTS}.` }
const KEY = { type: "string", description: "Issue key, like ABC-123." }

export function jiraTools(client: JiraClient): McpTool[] {
  const keyOf = (args: unknown): string | null => {
    const key = isRecord(args) && typeof args.key === "string" ? args.key.trim() : ""
    return ISSUE_KEY.test(key) ? key : null
  }
  return [
    {
      name: JIRA_SEARCH_TOOL,
      description: `Search Jira issues with JQL. One line each: key, [status], summary, (assignee, updated). At most ${MAX_RESULTS}. Read-only.`,
      inputSchema: { type: "object", properties: { jql: { type: "string", description: "A JQL query." }, limit: LIMIT }, required: ["jql"] },
      call: async (args, context) => {
        const jql = isRecord(args) && typeof args.jql === "string" ? args.jql.trim() : ""
        if (jql === "" || jql.length > MAX_JQL) return refuse(`jql: a JQL query, up to ${MAX_JQL} characters.`)
        const max = count(isRecord(args) ? args.limit : undefined)
        if (max === null) return refuse(`limit: a whole number from 1 to ${MAX_RESULTS}.`)
        const found = await client.search(jql, max, context?.signal)
        return found.ok ? answer(searchText(found.body, max)) : refuse(found.error)
      },
    },
    {
      name: JIRA_ISSUE_TOOL,
      description: "One Jira issue: summary line, type, priority, reporter, labels and the description as plain text (cut when long). Read-only.",
      inputSchema: { type: "object", properties: { key: KEY }, required: ["key"] },
      call: async (args, context) => {
        const key = keyOf(args)
        if (key === null) return refuse("key: an issue key like ABC-123.")
        const found = await client.issue(key, context?.signal)
        if (!found.ok) return refuse(found.error)
        const text = issueText(found.body)
        return text === null ? refuse("error: Jira's answer was not understood") : answer(text)
      },
    },
    {
      name: JIRA_MY_ISSUES_TOOL,
      description: `The signed-in owner's open Jira issues (assigned to them, not done), newest update first. At most ${MAX_RESULTS}. Read-only.`,
      inputSchema: { type: "object", properties: { limit: LIMIT } },
      call: async (args, context) => {
        const max = count(isRecord(args) ? args.limit : undefined)
        if (max === null) return refuse(`limit: a whole number from 1 to ${MAX_RESULTS}.`)
        const found = await client.search(MY_OPEN_JQL, max, context?.signal)
        return found.ok ? answer(searchText(found.body, max)) : refuse(found.error)
      },
    },
    {
      name: JIRA_COMMENTS_TOOL,
      description: `The newest comments on a Jira issue as plain text, each cut when long. At most ${MAX_RESULTS}. Read-only.`,
      inputSchema: { type: "object", properties: { key: KEY, limit: LIMIT }, required: ["key"] },
      call: async (args, context) => {
        const key = keyOf(args)
        if (key === null) return refuse("key: an issue key like ABC-123.")
        const max = count(isRecord(args) ? args.limit : undefined)
        if (max === null) return refuse(`limit: a whole number from 1 to ${MAX_RESULTS}.`)
        const found = await client.comments(key, max, context?.signal)
        return found.ok ? answer(commentsText(found.body, max)) : refuse(found.error)
      },
    },
  ]
}
