import os from "node:os"
import { defineConfig } from "vitest/config"

// Many tests start real processes (git, node, shells). On a busy machine too many at once make process stops
// (taskkill on Windows) slower than the tests' time limits, so cap the workers at half the cores, at most 4.
const workers = Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2)))

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setupClaudeStub.ts"],
    // Each run makes its temp folders in a folder of its own and fails if a test leaves one behind.
    globalSetup: ["tests/tempGuard.ts"],
    maxWorkers: workers,
    // Process tests wait on real stops; a little more than the 5 s default keeps them from racing the stop grace.
    testTimeout: 15_000,
    // Hooks stop real processes too (up to 5 s each in ownedProcess), so they get the same room under load.
    hookTimeout: 30_000,
  },
})
