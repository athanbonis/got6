import { expect, test } from "vitest"
import type { AutoLinkView } from "../../src/shared/autoLinks.js"
import { addedByText, autoIdsWithout, ownedLinks, previousTopic, replyHref, versionText } from "../../web/src/autoLinkRows.js"
import { parseHash } from "../../web/src/route.js"

const row = (id: string): AutoLinkView => ({ id, label: id, url: `https://github.com/acme/widgets/pull/${id}`, by: "Ada", paneId: "p1", messageId: "m 1", at: "2026-12-01T10:00:00.000Z" })

test("a save sends every auto link it showed, and keeps all but the removed one", () => {
  expect(autoIdsWithout({ autoLinks: [row("1"), row("2")], moreLinks: [row("3")] }, "2")).toEqual({ seen: ["1", "2", "3"], kept: ["1", "3"] })
  expect(autoIdsWithout({ autoLinks: [row("1")] }, null)).toEqual({ seen: ["1"], kept: ["1"] })
  expect(autoIdsWithout({}, null)).toEqual({ seen: [], kept: [] })
})

test("editing an auto link's label adds it to the owner's links", () => {
  expect(ownedLinks([{ label: "a", url: "https://example.com" }], row("1"), "Main PR")).toEqual([
    { label: "a", url: "https://example.com" },
    { label: "Main PR", url: row("1").url },
  ])
})

test("the added-by mark opens the reply", () => {
  expect(addedByText(row("1"))).toBe("added by Ada")
  expect(parseHash(replyHref("w 1", row("1")))).toEqual({ view: "activity", item: { spaceId: "w 1", messageId: "m 1" } })
})

test("restore previous takes the newest earlier version", () => {
  const version = { text: "Grow tomatoes", by: "owner" as const, at: "2026-12-01T10:00:00.000Z" }
  expect(previousTopic(undefined)).toBeNull()
  expect(previousTopic([version, { ...version, text: "older" }])).toBe(version)
  expect(versionText({ ...version, text: "" })).toBe("(empty)")
})
