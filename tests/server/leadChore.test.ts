import { expect, test } from "vitest"
import { LEAD_CHORE_REFUSAL, leadChoreLabel, leadChoreRefusal } from "../../src/server/lead/leadChore.js"

const refused = (command: string): string | null => leadChoreRefusal(command, false)

test.each([
  "gh pr create --title x --body y",
  "gh pr edit 212 --add-label ready",
  "gh pr merge 5 --squash",
  "gh pr close 7",
  "gh pr comment 7 -b hi",
  "gh pr review 7 --approve",
  "gh issue create -t x",
  "gh issue edit 3 --add-label bug",
  "gh issue close 3",
  "gh label create bug",
  "gh release create v1",
  "gh workflow run test.yml",
  "gh run watch 123",
  "gh run rerun 123",
  "gh -R a/b pr edit 1 --title x",
  "gh api -X POST repos/a/b/issues",
  "gh api repos/a/b --method PATCH",
  "gh pr checks 4 --watch",
  "cd repo && gh pr merge 5",
  "GH_TOKEN=x gh pr close 7",
])("refuses a gh write: %s", (command) => {
  expect(refused(command)).toBe(LEAD_CHORE_REFUSAL)
})

test.each([
  "for n in 1 2 3; do gh pr view $n; done",
  "for pr in $(gh pr list --json number -q '.[].number'); do echo $pr; done",
  "while read n; do gh pr edit $n --add-label x; done < list.txt",
  "gh pr list | xargs -n1 gh pr view",
  "echo 1 2 | xargs -n1 gh pr close",
  "seq 3 | parallel gh pr merge {}",
  "for b in a b; do git push origin $b; done",
  "git branch | xargs git push origin",
])("refuses a loop around gh or git push: %s", (command) => {
  expect(refused(command)).toBe(LEAD_CHORE_REFUSAL)
})

test.each(["sleep 6", "sleep 30", "sleep 1m", "sleep 2 3 4", "sleep 0.5h", "echo hi; sleep 60 && echo done"])("refuses a long sleep: %s", (command) => {
  expect(refused(command)).toBe(LEAD_CHORE_REFUSAL)
})

test.each(["sleep 5", "sleep 1", "sleep 0.5", "sleep", "sleep $n"])("allows a short or unclear sleep: %s", (command) => {
  expect(refused(command)).toBeNull()
})

test.each(["pnpm test", "npm run build", "pnpm install", "tsc --noEmit", "cargo build", "bash -c 'pnpm test'", "cd a && pnpm typecheck"])("refuses what heavySegment finds: %s", (command) => {
  expect(refused(command)).toBe(LEAD_CHORE_REFUSAL)
})

test.each([
  'echo "gh pr merge 5"',
  "echo 'gh pr edit 1'",
  'git commit -m "gh pr close 3"',
  'grep "gh pr create" notes.md',
  'for f in a b; do echo "gh pr merge"; done',
  'echo "sleep 60"',
  "cat docs/gh-pr-edit.md",
  "ls gh",
])("allows text that only mentions a chore: %s", (command) => {
  expect(refused(command)).toBeNull()
})

test.each(["git fetch origin", "git fetch --all --prune", "git merge origin/main", "git log --oneline -5", "git diff main...HEAD", "git status", "git push origin main", "git push"])("allows git: %s", (command) => {
  expect(refused(command)).toBeNull()
})

test.each([
  "gh pr view 212",
  "gh pr list --state open",
  "gh pr checks 4",
  "gh pr diff 4",
  "gh issue view 3",
  "gh issue list",
  "gh run list",
  "gh run view 12 --log",
  "gh release list",
  "gh api repos/a/b/pulls",
  "gh api -X GET repos/a/b",
  "gh auth status",
  "cat a.txt",
  "rg foo src",
  "ls -la",
  "for f in *.md; do cat $f; done",
  "",
])("allows reads: %s", (command) => {
  expect(refused(command)).toBeNull()
})

test.each(["gh pr merge 5", "for n in 1 2; do gh pr edit $n; done", "sleep 60", "pnpm test", "gh pr checks 4 --watch"])("a background call is allowed: %s", (command) => {
  expect(leadChoreRefusal(command, true)).toBeNull()
  expect(leadChoreLabel(command, true)).toBeNull()
})

test("the label names the offending part, trimmed", () => {
  expect(leadChoreLabel("cd x && gh pr edit 212  --add-label ready", false)).toBe("gh pr edit 212 --add-label ready")
  expect(leadChoreLabel(`gh pr comment 1 -b "${"a".repeat(200)}"`, false)?.length).toBe(80)
})
