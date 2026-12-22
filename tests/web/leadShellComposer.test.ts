import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

const read = (path: string): string => readFileSync(new URL(`../../web/src/${path}`, import.meta.url), "utf8")

test("the lead shell: the chat, with the real composer, goes inside the frame", () => {
  const home = read("LeadHomePane.tsx")
  expect(home).toMatch(/<LeadShellFrame[\s\S]*?>\s*\{chat\}\s*<\/LeadShellFrame>/)
  // One chat node, so the box, "+", mic, Talk and Send are the usual components.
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
  expect(read("MessageItem.tsx")).toMatch(/const replyFooter = inNewShell && !mine && message\.kind === "reply"/)
  expect(read("MessageItem.tsx")).toMatch(/\{replyFooter && \(\s*<div className="ls-speak">\s*<SpeakButton/)
  expect(read("leadShell/leadShell.css")).toMatch(/\.ls-speak \.act \{[^}]*min-height: 44px/)
})

test("the lead shell: one design at every width, its header in the top bar's slot", () => {
  const home = read("LeadHomePane.tsx")
  expect(home).not.toContain("newShellActive")
  expect(home).toContain("headSlot={props.railSlot}")
  const frame = read("leadShell/LeadShellFrame.tsx")
  expect(frame).toContain("{props.headSlot === null && head}")
  expect(frame).toContain("ls-shellbtn")
})

test("a long idle dims nothing: the old idle view stays gone, no dim class, no dim CSS", () => {
  const home = read("LeadHomePane.tsx")
  expect(home).not.toMatch(/useShellIdle|shell-centred|idle\./)
  expect(home).toContain('<div className="lead-main">')
  for (const css of ["shell/shell.css", "leadHome.css", "styles.css", "phoneLayout.css", "leadShell/leadShell.css"]) {
    const text = read(css)
    expect(text, css).not.toContain("shell-centred")
    expect(text, css).not.toMatch(/\.lead-chat\s*\{[^}]*opacity/)
  }
  for (const gone of ["shell/shellIdle.ts", "shell/useShellIdle.ts", "liveCalm.ts"]) expect(() => read(gone), gone).toThrow()
})
