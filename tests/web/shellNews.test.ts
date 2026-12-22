import { expect, test } from "vitest"
import { backLabel, chatEnd, newsSince, newsSpoken, newsText } from "../../web/src/leadShell/shellNews.js"

const reply = (at: string) => ({ kind: "reply" as const, at })
const prompt = (at: string) => ({ kind: "prompt" as const, at })
const chat = [prompt("2026-12-22T10:00:00.000Z"), reply("2026-12-22T10:01:00.000Z")]

test("shell news: nothing new when the shell comes in front", () => {
  expect(newsSince(chat, chatEnd(chat))).toBe(0)
})

test("shell news: counts the lead's messages that come after, not the owner's", () => {
  const end = chatEnd(chat)
  const later = [...chat, reply("2026-12-22T10:05:00.000Z"), prompt("2026-12-22T10:06:00.000Z"), reply("2026-12-22T10:07:00.000Z")]
  expect(newsSince(later, end)).toBe(2)
})

test("shell news: older messages loading in above are not new", () => {
  expect(newsSince([reply("2026-12-22T09:00:00.000Z"), ...chat], chatEnd(chat))).toBe(0)
})

test("shell news: a chat still loading has nothing new", () => {
  expect(chatEnd([])).toBeNull()
  expect(newsSince(chat, null)).toBe(0)
})

test("shell news: the words on the button and for a screen reader", () => {
  expect(newsText(0)).toBeNull()
  expect(newsText(1)).toBe("1 new")
  expect(newsText(3)).toBe("3 new")
  expect(backLabel(0)).toBe("Back to chat")
  expect(backLabel(1)).toBe("Back to chat, 1 new")
  expect(newsSpoken(0)).toBe("")
  expect(newsSpoken(1)).toBe("1 new message from the lead")
  expect(newsSpoken(2)).toBe("2 new messages from the lead")
})
