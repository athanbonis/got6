import { expect, test } from "vitest"
import { withoutLeadMention } from "../../web/src/leadMention.js"

test("a leading @lead goes; the rest of the text stays as typed", () => {
  expect(withoutLeadMention("@Got6 ship it", "Got6")).toBe("ship it")
  expect(withoutLeadMention("@got6   ship it", "Got6")).toBe("ship it")
  expect(withoutLeadMention("@Got6\nfirst line", "Got6")).toBe("first line")
  expect(withoutLeadMention("@Got6", "Got6")).toBe("")
})

test("other mentions and names stay", () => {
  expect(withoutLeadMention("@alpha ship it", "Got6")).toBe("@alpha ship it")
  expect(withoutLeadMention("@Got6-bot ship it", "Got6")).toBe("@Got6-bot ship it")
  expect(withoutLeadMention("Tell @Got6 later", "Got6")).toBe("Tell @Got6 later")
  expect(withoutLeadMention("@Got6 ship it", "")).toBe("@Got6 ship it")
})

test("a renamed lead with odd characters is matched literally", () => {
  expect(withoutLeadMention("@lead.1 go", "lead.1")).toBe("go")
  expect(withoutLeadMention("@leadX1 go", "lead.1")).toBe("@leadX1 go")
})
