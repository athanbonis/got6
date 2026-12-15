// Which settings a space's Settings tab shows, in which group. Folder spaces and the lead desk differ.
export type SettingId =
  | "account"
  | "provider"
  | "permissions"
  | "startInMain"
  | "autoHandover"
  | "workflowPack"
  | "worktreeSetup"
  | "extraRepos"
  | "attachedRepos"
  | "repoTrust"
  | "spendLimit"
  | "spaceLimits"
  | "leadMessages"
  | "leadPause"

export interface SettingsGroup {
  title: string
  settings: SettingId[]
}

export function settingsGroups(space: { folderSpace?: boolean; leadDesk?: boolean }): SettingsGroup[] {
  const folder = space.folderSpace === true
  const desk = space.leadDesk === true
  const agents: SettingId[] = ["account", "provider", "permissions", ...(folder ? [] : ["startInMain" as const]), "autoHandover", "workflowPack"]
  const repo: SettingId[] = [...(folder ? ["attachedRepos" as const] : ["worktreeSetup" as const, "extraRepos" as const]), ...(desk ? [] : ["repoTrust" as const])]
  const limits: SettingId[] = ["spendLimit", "spaceLimits", desk ? "leadPause" : "leadMessages"]
  return [
    { title: "Agents", settings: agents },
    { title: "Repo", settings: repo },
    { title: "Limits and lead", settings: limits },
  ]
}
