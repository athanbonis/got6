import { expect, test } from "vitest"
import { adapterFor, betaKinds, canLead, claudeIsRawCommand, kindLabels, modelLists, modelOption, reportedModelLabel, savedRunArgs, usageOwner } from "../../src/server/engine/adapters.js"
import { SUPPORTED_AGENT_TYPES, WORKTREE_AGENT_TYPES } from "../../src/shared/types.js"

test("every supported agent type has an adapter", () => {
  for (const agentType of SUPPORTED_AGENT_TYPES) expect(adapterFor(agentType)).not.toBeNull()
})
test("only a kind with Got6's prompt tool and lead arguments can lead", () => {
  expect(canLead("claude")).toBe(true)
  expect(canLead("antigravity")).toBe(false)
  expect(canLead("codex")).toBe(true)
  expect(canLead("nope")).toBe(false)
})
test("unsupported agent type has no adapter", () => {
  expect(adapterFor("gemini")).toBeNull()
})
test("WORKTREE_AGENT_TYPES lists exactly the supported types whose adapter has worktreeArgs", () => {
  for (const agentType of WORKTREE_AGENT_TYPES) expect(SUPPORTED_AGENT_TYPES).toContain(agentType)
  for (const agentType of SUPPORTED_AGENT_TYPES) {
    expect(adapterFor(agentType)?.worktreeArgs !== undefined).toBe(WORKTREE_AGENT_TYPES.includes(agentType))
  }
})
test("the claude adapter starts a named worktree", () => {
  expect(adapterFor("claude")?.worktreeArgs?.("fresh")).toEqual(["--worktree", "fresh"])
})

test("the claude adapter offers versioned models, set with --model at start", () => {
  const models = adapterFor("claude")?.models
  expect(models?.options).toEqual([
    { id: "claude-fable-5-2", label: "Fable 5.2" },
    { id: "claude-opus-5-5", label: "Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5" },
  ])
  expect(models?.startArgs("claude-sonnet-5-5")).toEqual(["--model", "claude-sonnet-5-5"])
})

test("modelOption finds only a declared model of that agent type", () => {
  expect(modelOption("claude", "claude-opus-5-5")).toEqual({ id: "claude-opus-5-5", label: "Opus 5.5" })
  expect(modelOption("claude", "opus[1m]")).toBeNull()
  expect(modelOption("claude", "")).toBeNull()
  expect(modelOption("claude", 5)).toBeNull()
  expect(modelOption("claude", "toString")).toBeNull()
  expect(modelOption("gemini", "opus")).toBeNull()
})

test("an old alias a saved agent holds gives the model that replaced it", () => {
  expect(modelOption("claude", "fable")?.id).toBe("claude-fable-5-2")
  expect(modelOption("claude", "opus")?.id).toBe("claude-opus-5-5")
  expect(modelOption("claude", "sonnet")?.id).toBe("claude-sonnet-5-5")
  expect(modelOption("claude", "haiku")?.id).toBe("claude-haiku-5-5")
  expect(savedRunArgs("claude", "opus", null)).toEqual(["--model", "claude-opus-5-5"])
  expect(modelOption("codex", "opus")).toBeNull()
})

const OPENROUTER = { id: "openrouter", modelSet: false }
const CUSTOM = { id: "custom", modelSet: false, keepsModelId: true }

test("on a provider the effort stays, an alias stays, and a plain Claude id is left out", () => {
  expect(savedRunArgs("claude", "claude-opus-5-5", "high", OPENROUTER)).toEqual(["--effort", "high"])
  expect(savedRunArgs("claude", "claude-opus-5-5", null, { id: "bedrock", modelSet: true })).toEqual([])
  expect(savedRunArgs("claude", "sonnet", "high", OPENROUTER)).toEqual(["--model", "sonnet", "--effort", "high"])
  expect(savedRunArgs("claude", "claude-opus-5-5", "high")).toEqual(["--model", "claude-opus-5-5", "--effort", "high"])
})

test("a custom address keeps a picked Claude id unless a model is set for it", () => {
  expect(savedRunArgs("claude", "claude-opus-5-5", null, CUSTOM)).toEqual(["--model", "claude-opus-5-5"])
  expect(savedRunArgs("claude", "claude-opus-5-5", "low", { ...CUSTOM, modelSet: true })).toEqual(["--effort", "low"])
  expect(savedRunArgs("claude", "sonnet", null, { ...CUSTOM, modelSet: true })).toEqual(["--model", "sonnet"])
})

test("modelLists has ids and labels per supported agent type", () => {
  const lists = modelLists()
  expect(Object.keys(lists)).toEqual([...SUPPORTED_AGENT_TYPES])
  expect(lists.claude?.map((option) => option.id)).toEqual(["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"])
})

test("the claude adapter recognises its own reported ids by family and version; others are unknown", () => {
  const labelFor = adapterFor("claude")?.models?.labelFor
  expect(labelFor?.("claude-opus-9-1")).toBe("Opus 9.1")
  expect(labelFor?.("claude-sonnet-9[1m]")).toBe("Sonnet 9")
  expect(labelFor?.("claude-haiku-9-1-20990101")).toBe("Haiku 9.1")
  expect(labelFor?.("claude-fable-9")).toBe("Fable 9")
  expect(labelFor?.("claude-opusplan")).toBeNull()
  expect(labelFor?.("invented-model")).toBeNull()
})

test("Codex, Kimi, Antigravity and Grok are marked beta; Claude is not", () => {
  expect([...betaKinds()].sort()).toEqual(["antigravity", "codex", "grok", "kimi"])
})

test("reportedModelLabel maps through the adapter, else shows the id cut to 24 characters", () => {
  expect(reportedModelLabel("claude", "claude-opus-9-1")).toBe("Opus 9.1")
  expect(reportedModelLabel("claude", "invented-model")).toBe("invented-model")
  expect(reportedModelLabel("claude", "x".repeat(24))).toBe("x".repeat(24))
  expect(reportedModelLabel("claude", "y".repeat(30))).toBe(`${"y".repeat(23)}…`)
  expect(reportedModelLabel("gemini", "claude-opus-9-1")).toBe("claude-opus-9-1")
})

test("the claude adapter's model start arguments, used at start and on each resume", () => {
  expect(adapterFor("claude")?.models?.startArgs("claude-sonnet-5-5")).toEqual(["--model", "claude-sonnet-5-5"])
})

test("every supported adapter has a kind label; kindLabels lists them by agent type", () => {
  for (const agentType of SUPPORTED_AGENT_TYPES) expect(adapterFor(agentType)?.label).toBeTruthy()
  expect(adapterFor("claude")?.label).toBe("Claude")
  expect(kindLabels()).toEqual({ claude: "Claude", antigravity: "Antigravity", codex: "Codex", kimi: "Kimi", grok: "Grok" })
})

test("the usage owner is the adapter's short kind word", () => {
  expect(usageOwner("claude")).toBe("Claude")
  expect(usageOwner("gemini")).toBeNull()
})

test("a Claude command is one line starting with /name", () => {
  expect(claudeIsRawCommand("/compact")).toBe(true)
  expect(claudeIsRawCommand(" /review 12 ")).toBe(true)
  expect(claudeIsRawCommand("/tools:fmt src/a.ts")).toBe(true)
  expect(claudeIsRawCommand("/compact\nand more")).toBe(false)
  expect(claudeIsRawCommand("/usr/bin is missing")).toBe(false)
  expect(claudeIsRawCommand("please /compact")).toBe(false)
  expect(claudeIsRawCommand("/")).toBe(false)
  expect(adapterFor("claude")?.isRawCommand).toBe(claudeIsRawCommand)
})

const READING = { size: 1_000_000, usedPercentage: 55, inputTokens: 550_000, outputTokens: 2_000, compactWindow: null }

test("the claude context meter shows Claude's own used_percentage", () => {
  const meter = adapterFor("claude")?.contextMeter
  expect(meter?.(READING).percent).toBe(55)
  expect(meter?.({ ...READING, usedPercentage: null }).percent).toBeNull()
})

test("the claude compaction point: the auto-compact window, capped at the model's window", () => {
  const meter = adapterFor("claude")!.contextMeter!
  expect(meter({ ...READING, compactWindow: 800_000 }).compactAtPercent).toBe(80)
  expect(meter({ ...READING, size: 200_000, compactWindow: 150_000 }).compactAtPercent).toBe(75)
  // Compacting at the limit itself says nothing new.
  expect(meter({ ...READING, size: 200_000, compactWindow: 500_000 }).compactAtPercent).toBeNull()
})

test("the claude compaction point is not guessed: an unknown point shows no mark, on any window", () => {
  const meter = adapterFor("claude")!.contextMeter!
  expect(meter(READING).compactAtPercent).toBeNull()
  expect(meter({ ...READING, size: 200_000 }).compactAtPercent).toBeNull()
  expect(meter({ ...READING, size: null, compactWindow: 800_000 }).compactAtPercent).toBeNull()
})
