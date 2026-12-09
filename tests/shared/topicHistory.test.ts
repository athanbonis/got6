import { expect, test } from "vitest"
import { MAX_TOPIC_HISTORY, ownerTopic, parseTopicHistory, pushVersion, type TopicVersion } from "../../src/shared/topicHistory.js"

const AT = "2026-12-01T10:00:00.000Z"
const v = (text: string, by: TopicVersion["by"] = "owner"): TopicVersion => ({ text, by, at: AT })

test("versions go newest first, never empty, never the same twice in a row, at most 10", () => {
  expect(pushVersion([v("a")], v("b"))).toEqual([v("b"), v("a")])
  expect(pushVersion([v("a")], v(""))).toEqual([v("a")])
  expect(pushVersion([v("a")], v("a", "auto"))).toEqual([v("a")])
  const full = Array.from({ length: MAX_TOPIC_HISTORY }, (_, n) => v(`v${n}`))
  expect(pushVersion(full, v("new"))).toHaveLength(MAX_TOPIC_HISTORY)
})

test("the owner's topic is the current one, or the newest the owner wrote", () => {
  expect(ownerTopic("now", "owner", [])).toBe("now")
  expect(ownerTopic("PR #1: open", "auto", [v("PR #1: draft", "auto"), v("mine"), v("older")])).toBe("mine")
  expect(ownerTopic("PR #1: open", "auto", [])).toBe("")
})

test("stored history that fails a check is dropped", () => {
  expect(parseTopicHistory([v("a"), { text: "b", by: "x", at: AT }, { text: "c", by: "owner", at: "soon" }, "junk"])).toEqual([v("a")])
  expect(parseTopicHistory("junk")).toEqual([])
})
