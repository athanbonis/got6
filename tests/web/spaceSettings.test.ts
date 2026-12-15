import { expect, test } from "vitest"
import { settingsGroups } from "../../web/src/spaceSettings.js"

test("a repo space shows every repo setting, grouped as Agents, Repo, and Limits and lead", () => {
  expect(settingsGroups({})).toEqual([
    { title: "Agents", settings: ["account", "provider", "permissions", "startInMain", "autoHandover", "workflowPack"] },
    { title: "Repo", settings: ["worktreeSetup", "extraRepos", "repoTrust"] },
    { title: "Limits and lead", settings: ["spendLimit", "spaceLimits", "leadMessages"] },
  ])
})

test("a folder space shows attached repos instead of worktree setup, extra repos and start in main", () => {
  const groups = settingsGroups({ folderSpace: true })
  expect(groups[0].settings).not.toContain("startInMain")
  expect(groups[1].settings).toEqual(["attachedRepos", "repoTrust"])
})

test("the lead desk has Pause instead of lead messages, and no repo trust", () => {
  const groups = settingsGroups({ leadDesk: true })
  expect(groups[1].settings).toEqual(["worktreeSetup", "extraRepos"])
  expect(groups[2].settings).toEqual(["spendLimit", "spaceLimits", "leadPause"])
})
