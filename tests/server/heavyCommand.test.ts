import { expect, test } from "vitest"
import { heavySegment, isHeavyCommand } from "../../src/server/gates/heavyCommand.js"

test.each([
  "pnpm test",
  "pnpm run test:server",
  "pnpm -r test",
  "pnpm --filter web typecheck",
  "npm test",
  "npm run build",
  "yarn build",
  "pnpm install",
  "npm ci",
  "bun install",
  "npx vitest run tests/a.test.ts",
  "pnpm exec tsc --noEmit",
  "pnpm dlx jest",
  "vitest",
  "tsc -p tsconfig.json",
  "npx playwright test",
  "vite build",
  "cargo test --workspace",
  "cargo build --release",
  "go test ./...",
  "dotnet build",
  "./gradlew build",
  "mvn clean install",
  "pytest -q",
  "python -m pytest tests",
  "pip install -r requirements.txt",
  "docker build -t x .",
  "cd web && pnpm test",
  "FOO=1 pnpm test",
  "time pnpm build",
  "git status; pnpm typecheck | tail -5",
  "pnpm test > $TEMP/log.txt 2>&1",
  "bash -c 'pnpm test'",
  "C:\\tools\\pnpm.cmd test",
  "PNPM TEST",
])("heavy: %s", (command) => {
  expect(isHeavyCommand(command)).toBe(true)
})

test.each([
  "",
  "ls -la",
  'git commit -m "pnpm test passes"',
  "echo 'run pnpm test; then done'",
  "cat package.json",
  "pnpm --version",
  "pnpm run dev",
  "npm run lint",
  "tsc --version",
  'grep -rn "pnpm test" docs',
  "git log --oneline",
  "node scripts/hello.mjs",
  "pnpm list",
  "cargo fmt",
  "go version",
  "vite",
])("not heavy: %s", (command) => {
  expect(isHeavyCommand(command)).toBe(false)
})

test("the heavy part is named for the card, cut at 80 characters", () => {
  expect(heavySegment("cd web && pnpm test --run")).toBe("pnpm test --run")
  expect(heavySegment("ls")).toBeNull()
  expect(heavySegment(`pnpm test ${"x".repeat(200)}`)?.length).toBe(80)
})
