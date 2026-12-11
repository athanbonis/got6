import { expect, test } from "vitest"
import { candidateName, projectSlug } from "../../src/server/core/projectFolder.js"

test("projectSlug: lower case, dashes for anything else, never empty or a Windows device name", () => {
  expect(projectSlug("Shop Front")).toBe("shop-front")
  expect(projectSlug("api_v2.next")).toBe("api_v2.next")
  expect(projectSlug("a  --  b")).toBe("a-b")
  expect(projectSlug("Notes.")).toBe("notes")
  expect(projectSlug("---")).toBe("project")
  expect(projectSlug("")).toBe("project")
  expect(projectSlug("CON")).toBe("con-project")
  expect(projectSlug("lpt1.txt")).toBe("lpt1.txt-project")
  expect(projectSlug("console")).toBe("console")
})

test("candidateName adds a counter from the second try", () => {
  expect(candidateName("shop", 1)).toBe("shop")
  expect(candidateName("shop", 2)).toBe("shop-2")
})
