import type { McpTool } from "../../permissions/permissionMcp.js"
import { createJiraClient, type JiraFetch } from "./jiraClient.js"
import type { JiraStore } from "./jiraStore.js"
import { jiraTools } from "./jiraTools.js"

export { openJiraStore, type JiraStore } from "./jiraStore.js"
export type { JiraFetch } from "./jiraClient.js"

// The tools to list now: none until a token is set, so a Jira that is off is not in any agent's tool list.
export function jiraToolsNow(store: JiraStore, fetchImpl: JiraFetch): McpTool[] {
  return store.creds() === null ? [] : jiraTools(createJiraClient(() => store.creds(), fetchImpl))
}
