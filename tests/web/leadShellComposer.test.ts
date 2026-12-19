import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

const read = (path: string): string => readFileSync(new URL(`../../web/src/${path}`, import.meta.url), "utf8")

test("lead shell on: the same chat, with the real composer, goes inside the frame", () => {
  const home = read("LeadHomePane.tsx")
  expect(home).toMatch(/\{newShell \? \(\s*<LeadShellFrame[\s\S]*?>\s*\{chat\}\s*<\/LeadShellFrame>\s*\) : \(\s*chat\s*\)\}/)
  // One chat node for both branches, so the box, "+", mic, Talk and Send are the same components either way.
  expect(home).toContain("props.renderChat(")
  expect(home.match(/props\.renderChat\(/g)).toHaveLength(1)
})

test("lead shell on: the composer parts stay in Composer (attach, mic, Talk beside Send, Send)", () => {
  const composer = read("Composer.tsx")
  expect(composer).toContain('aria-label="Attach files"')
  expect(composer).toContain("<MicButton")
  expect(composer).toContain("{props.beside}")
  expect(read("App.tsx")).toContain("composerBesideSend={<TalkButton talk={talk} />}")
  expect(read("leadShell/leadShell.css")).not.toMatch(/composer|send-round|\.mic|talk-round/)
})

test("lead shell on: Read aloud is the existing button, under a lead reply, at a full tap size", () => {
  expect(read("MessageItem.tsx")).toMatch(/inNewShell && !mine && message\.kind === "reply" && \(\s*<div className="ls-speak">\s*<SpeakButton/)
  expect(read("leadShell/leadShell.css")).toMatch(/\.ls-speak \.act \{[^}]*min-height: 44px/)
})

test("lead shell on desktop: the frame wraps the chat with its own header row; off leaves the chat as is", () => {
  const home = read("LeadHomePane.tsx")
  expect(home).toContain("newShellActive({ pref: leadShellOn, first,")
  expect(home).not.toMatch(/newShellActive\([^)]*railSlot/)
  expect(home).toContain("headSlot={props.railSlot ?? null}")
  const frame = read("leadShell/LeadShellFrame.tsx")
  expect(frame).toContain("{props.headSlot === null && head}")
  expect(frame).toContain("ls-shellbtn")
  // Off: the chat node is rendered bare.
  expect(home).toMatch(/\) : \(\s*chat\s*\)\}/)
})
