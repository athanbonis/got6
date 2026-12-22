import { expect, test } from "vitest"
import { leadIntroText } from "../../src/server/lead/leadTools.js"
import { projectAsksParagraph } from "../../src/server/lead/projectAsks.js"

test("the lead knows each menu line and the tool it ends in", () => {
  const text = projectAsksParagraph({ create: "create_space", rename: "rename", group: "group" })
  for (const line of ["I want to start a new project.", "I want to rename <project>.", "I want to move <project> to a group.", "I want to make a new group.", "I want to rename the <name> group."]) expect(text).toContain(line)
  expect(text).toContain("Then create_space")
  expect(text).toContain("say project to them, never space")
  expect(text).toContain("None of these deletes a project")
})

test("the intro carries it", () => {
  expect(leadIntroText("Lead", "")).toContain("I want to start a new project.")
})
