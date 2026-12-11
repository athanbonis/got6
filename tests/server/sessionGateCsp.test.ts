import Fastify from "fastify"
import { expect, test } from "vitest"
import { createOpenLinks } from "../../src/server/core/openLinks.js"
import { pageCsp } from "../../src/server/core/pageCsp.js"
import { registerSessionGate } from "../../src/server/http/sessionGate.js"

async function pageHeader(voiceOn?: () => boolean): Promise<string> {
  const app = Fastify()
  registerSessionGate(app, { sessionKey: "k", hookToken: "t", webRoot: null, openLinks: createOpenLinks(() => 0), ...(voiceOn === undefined ? {} : { voiceOn }) })
  const res = await app.inject({ method: "GET", url: "/", headers: { host: "127.0.0.1:4500", "sec-fetch-mode": "navigate" } })
  await app.close()
  return String(res.headers["content-security-policy"])
}

test("the page gets the strict policy unless voice is on, read at each page load", async () => {
  expect(await pageHeader()).toBe(pageCsp(false))
  let on = false
  expect(await pageHeader(() => on)).toBe(pageCsp(false))
  on = true
  expect(await pageHeader(() => on)).toBe(pageCsp(true))
})
