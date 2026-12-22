// Which settings a space's Settings tab shows, in which group. Folder spaces and the lead desk differ.
export type SettingId =
  | "account"
  | "provider"
  | "permissions"
  | "startInMain"
  | "autoHandover"
  | "preset"
  | "workflowPack"
  | "worktreeSetup"
  | "extraRepos"
  | "attachedRepos"
  | "repoTrust"
  | "spendLimit"
  | "spendCap"
  | "spaceLimits"
  | "leadMessages"
  | "leadPause"

export interface SettingsGroup {
  title: string
  settings: SettingId[]
}

export interface SpaceSettingsLayout {
  // Shown at once.
  first: SettingId[]
  // Under the closed Advanced.
  advanced: SettingsGroup[]
}

export function spaceSettingsLayout(space: { folderSpace?: boolean; leadDesk?: boolean }): SpaceSettingsLayout {
  const folder = space.folderSpace === true
  const desk = space.leadDesk === true
  return {
    first: ["permissions", "account", "provider", ...(folder ? ["attachedRepos" as const] : []), desk ? "leadPause" : "repoTrust"],
    advanced: [
      { title: "Agents", settings: [...(desk ? [] : ["preset" as const]), "autoHandover", "workflowPack"] },
      ...(folder ? [] : [{ title: "Worktrees", settings: ["startInMain" as const, "worktreeSetup" as const, "extraRepos" as const] }]),
      { title: "Limits and lead", settings: ["spendLimit", "spendCap", "spaceLimits", ...(desk ? [] : ["leadMessages" as const])] },
    ],
  }
}
