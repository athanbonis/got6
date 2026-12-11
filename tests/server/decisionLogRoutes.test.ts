import { expect, test } from "vitest"
import { readDecisionLog } from "../../src/server/spaces/decisionLogRoutes.js"
import { memorySpaceDecisions, type SpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"

const entry = (question: string) => ({ at: new Date(2026, 11, 1, 9, 0), question, answer: "yes", reason: "", who: "owner", link: "card d1" })

async function setup() {
  const decisions = memorySpaceDecisions()
  await decisions.append(decisions.fileFor("w1", null), entry("alpha one"))
  await decisions.append(decisions.fileFor("w2", null), entry("beta one"))
  // w3's space is gone from Got6.
  await decisions.append(decisions.fileFor("w3", null), entry("old one"))
  return decisions
}

const spaces = [{ id: "w1", label: "alpha", home: null }, { id: "w2", label: "beta", home: null }]

test("every space's file is read; a file of a space that is gone is shown, marked archived", async () => {
  const log = await readDecisionLog({ decisions: await setup(), spaces: () => spaces, cardOf: () => undefined })
  expect(log.rows.map((row) => [row.space, row.archived])).toEqual([["alpha", false], ["beta", false], ["w3", true]])
  expect(log.warnings).toEqual([])
})

test("one unreadable file gives a warning and the rest is still there", async () => {
  const decisions = await setup()
  const broken: SpaceDecisions = {
    ...decisions,
    readAll: async (file) => {
      if (file.endsWith("w2.md")) throw Object.assign(new Error("secret path C:\\x"), { code: "EBUSY" })
      return decisions.readAll(file)
    },
  }
  const log = await readDecisionLog({ decisions: broken, spaces: () => spaces, cardOf: () => undefined })
  expect(log.rows.map((row) => row.space)).toEqual(["alpha", "w3"])
  expect(log.warnings).toEqual([{ space: "beta", kind: "unreadable", text: "beta: decisions file could not be read (EBUSY)." }])
})

test("a folder that can't be listed is a warning, not a failure", async () => {
  const decisions = await setup()
  const log = await readDecisionLog({ decisions: { ...decisions, list: async () => { throw Object.assign(new Error("x"), { code: "EACCES" }) } }, spaces: () => spaces, cardOf: () => undefined })
  expect(log.rows).toHaveLength(2)
  expect(log.warnings[0]?.text).toContain("EACCES")
})

test("a card id in a line is looked up for the outcome", async () => {
  const decisions = memorySpaceDecisions()
  await decisions.append(decisions.fileFor("w1", null), entry("alpha one"))
  const card = { id: "d1", title: "t", options: ["a", "b"], pick: 1, why: "", assumed: [], priority: "today" as const, about: { workspaceId: "w1", space: null, paneId: null, agent: null, sessionId: null, pr: null }, at: "x", answer: { option: 0, at: "x" } }
  const log = await readDecisionLog({ decisions, spaces: () => spaces, cardOf: (id) => (id === "d1" ? card : undefined) })
  expect(log.rows[0]?.outcome).toBe("changed")
})
