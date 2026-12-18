import { expect, test } from "vitest"
import { addMentions, buildRoster, findMentions } from "../../web/src/agentMentions.js"
import { parseRichText, type Inline } from "../../web/src/richText.js"
import type { Agent } from "../../src/shared/types.js"

const agent = (name: string, workspaceId: string, extra: Partial<Agent> = {}): Agent => ({ paneId: `p-${name}`, tabId: "t", workspaceId, name, gone: false, ...extra }) as Agent
const roster = buildRoster(
  [agent("lead-auto", "s1"), agent("lead-auto-and-tabbar", "s2"), agent("Atlas", "s3"), agent("old-one", "s4", { gone: true }), agent("Got6-lead", "s5", { deskLead: true })],
  [{ agentName: "seen-only" }],
)
const mentionsIn = (text: string): string[] => {
  const blocks = addMentions(parseRichText(text), roster)
  const out: string[] = []
  const walk = (content: Inline[]): void => {
    for (const node of content) {
      if (node.kind === "mention") out.push(`${node.name}:${node.target === null ? "-" : node.target.view === "lead" ? "lead" : node.target.id}`)
      else if ("children" in node && node.children) walk(node.children)
    }
  }
  for (const block of blocks) if ("content" in block) walk(block.content)
  return out
}

test("@name and a hyphenated bare name link to the agent's space", () => {
  expect(mentionsIn("Ask @lead-auto about it")).toEqual(["lead-auto:s1"])
  expect(mentionsIn("lead-auto is done.")).toEqual(["lead-auto:s1"])
  expect(mentionsIn("**lead-auto** and (lead-auto-and-tabbar)")).toEqual(["lead-auto:s1", "lead-auto-and-tabbar:s2"])
})

test("the longest name wins and a longer or prefixed name is no match", () => {
  expect(mentionsIn("lead-auto-and-tabbar")).toEqual(["lead-auto-and-tabbar:s2"])
  expect(mentionsIn("foo-lead-auto")).toEqual([])
  expect(mentionsIn("lead-auto-and-tabbar2")).toEqual([])
  expect(mentionsIn("lead-autos and @lead-auto2")).toEqual([])
})

test("the lead opens its page; an ended agent is bold, not linked", () => {
  expect(mentionsIn("@Got6-lead said")).toEqual(["Got6-lead:lead"])
  expect(mentionsIn("@old-one and seen-only ended")).toEqual(["old-one:-", "seen-only:-"])
})

test("unknown names stay as typed", () => {
  expect(mentionsIn("@foo and nobody-here")).toEqual([])
})

test("a plain word name needs the @ and the same case for a bare one", () => {
  expect(mentionsIn("Atlas is a map")).toEqual([])
  expect(mentionsIn("@Atlas, @atlas")).toEqual(["Atlas:s3", "Atlas:s3"])
})

test("nothing inside code, links, URLs, paths, emails or words", () => {
  expect(mentionsIn("run `lead-auto` now")).toEqual([])
  expect(mentionsIn("```\n@lead-auto\nlead-auto\n```")).toEqual([])
  expect(mentionsIn("[lead-auto](https://example.com/x)")).toEqual([])
  expect(mentionsIn("see https://github.com/o/r/tree/lead-auto and https://x.dev/agent-mentions")).toEqual([])
  expect(mentionsIn("src/lead-auto/x.ts and lead-auto/x and lead-auto.ts and ./lead-auto")).toEqual([])
  expect(mentionsIn("mail me@lead-auto.com or lead-auto@example.com")).toEqual([])
  expect(mentionsIn("branch feature/lead-auto #lead-auto x_lead-auto")).toEqual([])
})

test("findMentions keeps the text around a match and returns null without one", () => {
  expect(findMentions("nothing here", roster)).toBeNull()
  expect(findMentions("a @lead-auto, b", roster)).toEqual([
    { kind: "text", text: "a " },
    { kind: "mention", name: "lead-auto", target: { view: "space", id: "s1" } },
    { kind: "text", text: ", b" },
  ])
})

test("a live agent wins over an ended one of the same name", () => {
  const both = buildRoster([agent("twin", "s1", { gone: true }), agent("twin", "s2")], [{ agentName: "twin" }])
  expect(both.names.get("twin")?.target).toEqual({ view: "space", id: "s2" })
})

test("a plain Got6 in a sentence is not linked; Got6's own notes are not in the roster", () => {
  const withNotes = buildRoster([agent("Atlas", "s3")], [{ agentName: "Got6" }, { agentName: "seen-only" }])
  expect(withNotes.names.has("got6")).toBe(false)
  expect(findMentions("Got6 restarted the agents.", withNotes)).toBeNull()
  expect(findMentions("@Got6 restarted them.", withNotes)).toBeNull()
  const leadGot6 = buildRoster([agent("Got6", "s9", { deskLead: true })], [])
  expect(findMentions("Got6 is one shell everywhere.", leadGot6)).toBeNull()
  expect(findMentions("ask @Got6", leadGot6)).toEqual([{ kind: "text", text: "ask " }, { kind: "mention", name: "Got6", target: { view: "lead" } }])
})
