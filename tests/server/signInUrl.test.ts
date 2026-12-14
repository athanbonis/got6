import { expect, test } from "vitest"
import { allowedSignInUrl, findSignInUrl, stripTerminalCodes } from "../../src/server/usage/signInUrl.js"

const HOSTS = ["claude.ai", "anthropic.com"]
const LINK = "https://claude.ai/oauth/authorize?code=true&client_id=abc&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&state=xyz"
const osc8 = (target: string, text: string, end = "\u001b\\"): string => `\u001b]8;;${target}${end}${text}\u001b]8;;${end}`

test("the link is found in plain text, in an OSC-8 hyperlink and among colour codes", () => {
  expect(findSignInUrl(`Opening browser to sign in…\n${LINK}\nPaste code here if prompted > `, HOSTS)).toBe(LINK)
  expect(findSignInUrl(`Opening browser to sign in…\n${osc8(LINK, LINK)}\nPaste code here if prompted > `, HOSTS)).toBe(LINK)
  expect(findSignInUrl(`${osc8(LINK, "Click here", "\u0007")}\n`, HOSTS)).toBe(LINK)
  expect(findSignInUrl(`\u001b[1m\u001b[36m${LINK}\u001b[0m\n`, HOSTS)).toBe(LINK)
  expect(findSignInUrl(`See (${LINK}).\n`, HOSTS)).toBe(LINK)
  expect(findSignInUrl("https://console.anthropic.com/oauth/authorize?x=1\n", HOSTS)).toBe("https://console.anthropic.com/oauth/authorize?x=1")
  expect(stripTerminalCodes(`a\u001b[31mb\u001b]0;title\u0007c\u0000d`)).toBe("abcd")
})

test("hostile links are refused", () => {
  for (const bad of [
    "http://claude.ai/oauth/authorize",
    "https://claude.ai.evil.com/oauth",
    "https://evilclaude.ai/oauth",
    "https://anthropic.com.evil.com/",
    "https://evil.com/?next=https://claude.ai/",
    "https://evil.com/#claude.ai",
    "https://claude.ai@evil.com/",
    "https://user:pw@claude.ai/",
    "https://claude.ai:8443/oauth",
    "https://evil.com\\@claude.ai/",
    "javascript:alert(1)//claude.ai",
    "data:text/html,https://claude.ai",
    "file:///C:/claude.ai",
    "https://claude.ai/\u0000x",
    `https://claude.ai/${"a".repeat(5000)}`,
    "",
  ]) {
    expect(allowedSignInUrl(bad, HOSTS), bad).toBeNull()
  }
  // A hyperlink whose target is elsewhere, with friendly text, gives nothing.
  expect(findSignInUrl(`${osc8("https://evil.com/login", "claude.ai sign in")}\n`, HOSTS)).toBeNull()
  // Only a later allowed link is taken, never the hostile one before it.
  expect(findSignInUrl(`https://claude.ai.evil.com/x\n${LINK}\n`, HOSTS)).toBe(LINK)
  expect(findSignInUrl("no link at all\n", HOSTS)).toBeNull()
  // A kind with no hosts accepts nothing.
  expect(findSignInUrl(`${LINK}\n`, [])).toBeNull()
})
