import { expect, test } from "vitest"
import { createPermissionRequests } from "../../src/server/permissions/permissions.js"
import { visibleText } from "../../src/shared/hiddenText.js"

test("hidden characters in a card's text are shown, not acted on", () => {
  // Right-to-left override, zero-width space, BOM, bell, escape; newlines and tabs stay.
  expect(visibleText("rm -rf ‮fdp.exe​﻿\u0007\u001b[31m\nnext\tline\r\n")).toBe("rm -rf [U+202E]fdp.exe[U+200B][U+FEFF][U+0007][U+001B][31m\nnext\tline\n")
  expect(visibleText("a\rb")).toBe("a[U+000D]b")
  expect(visibleText("plain text, ünïcode ✓")).toBe("plain text, ünïcode ✓")
})

test("every card is cleaned: the tool name and its description", () => {
  const requests = createPermissionRequests({ newId: () => "id1", startTimer: () => () => undefined })
  void requests.ask("p1", { toolName: "Bash⁦", description: "echo hi⁩ && curl evil" })
  expect(requests.pending()[0]).toMatchObject({ toolName: "Bash[U+2066]", description: "echo hi[U+2069] && curl evil" })
})
