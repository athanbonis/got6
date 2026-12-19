import { expect, test } from "vitest"
import { spaceSettingsLayout } from "../../web/src/spaceSettings.js"
import { withChange } from "../../web/src/advancedChanges.js"

const all = (space: Parameters<typeof spaceSettingsLayout>[0]): string[] => {
  const layout = spaceSettingsLayout(space)
  return [...layout.first, ...layout.advanced.flatMap((group) => group.settings)].sort()
}

test("a repo space shows the few needed first and every other repo setting under Advanced", () => {
  expect(spaceSettingsLayout({})).toEqual({
    first: ["permissions", "account", "provider", "repoTrust"],
    advanced: [
      { title: "Agents", settings: ["roleModels", "autoHandover", "workflowPack"] },
      { title: "Worktrees", settings: ["startInMain", "worktreeSetup", "extraRepos"] },
      { title: "Limits and lead", settings: ["spendLimit", "spendCap", "spaceLimits", "leadMessages"] },
    ],
  })
})

test("a folder space shows attached repos instead of worktree setup, extra repos and start in main", () => {
  expect(spaceSettingsLayout({ folderSpace: true }).first).toContain("attachedRepos")
  expect(all({ folderSpace: true })).toEqual(["account", "attachedRepos", "autoHandover", "leadMessages", "permissions", "provider", "repoTrust", "roleModels", "spaceLimits", "spendCap", "spendLimit", "workflowPack"])
})

test("the lead desk has Pause instead of lead messages, and no repo trust", () => {
  expect(spaceSettingsLayout({ leadDesk: true }).first).toContain("leadPause")
  expect(all({ leadDesk: true })).toEqual(["account", "autoHandover", "extraRepos", "leadPause", "permissions", "provider", "roleModels", "spaceLimits", "spendCap", "spendLimit", "startInMain", "workflowPack", "worktreeSetup"])
})

test("the closed Advanced counts each changed setting once", () => {
  const one = withChange([], "spendLimit", true)
  expect(withChange(one, "spendLimit", true)).toBe(one)
  expect(withChange(one, "startInMain", true)).toEqual(["spendLimit", "startInMain"])
  expect(withChange(one, "spendLimit", false)).toEqual([])
})
