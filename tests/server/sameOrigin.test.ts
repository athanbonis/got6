import { expect, test } from "vitest"
import { isSameOrigin, type RequestOrigin } from "../../src/server/core/sameOrigin.js"

const HOST = "127.0.0.1:4517"
const OWN = `http://${HOST}`

type Case = [label: string, request: Partial<RequestOrigin>, navigable: boolean, expected: boolean]

const cases: Case[] = [
  ["page fetch GET, same-origin, no Origin", { fetchSite: "same-origin" }, false, true],
  ["page fetch POST with both headers", { method: "POST", fetchSite: "same-origin", origin: OWN }, false, true],
  ["POST with only a matching Origin (no Fetch Metadata)", { method: "POST", origin: OWN }, false, true],
  ["POST with only Sec-Fetch-Site same-origin", { method: "POST", fetchSite: "same-origin" }, false, true],
  ["GET with no headers at all (old browser, curl)", {}, false, true],
  ["HEAD with no headers", { method: "HEAD" }, false, true],
  ["POST with neither header", { method: "POST" }, false, false],
  ["DELETE with neither header", { method: "DELETE" }, false, false],
  ["Origin on another port", { method: "POST", origin: "http://127.0.0.1:8000" }, false, false],
  ["Origin on another port, GET", { origin: "http://127.0.0.1:8000" }, false, false],
  ["Origin with another host name for the same port", { method: "POST", origin: "http://localhost:4517" }, false, false],
  ["Origin with https", { method: "POST", origin: `https://${HOST}` }, false, false],
  ["Origin null", { method: "POST", origin: "null" }, false, false],
  ["Origin with a trailing slash", { method: "POST", origin: `${OWN}/` }, false, false],
  ["same-site (another local port)", { method: "POST", fetchSite: "same-site" }, false, false],
  ["same-site even with a matching Origin", { method: "POST", fetchSite: "same-site", origin: OWN }, false, false],
  ["cross-site", { fetchSite: "cross-site" }, false, false],
  ["same-origin site but foreign Origin", { method: "POST", fetchSite: "same-origin", origin: "http://127.0.0.1:8000" }, false, false],
  ["none for a navigation to a navigable route", { fetchSite: "none", fetchMode: "navigate" }, true, true],
  ["none for a navigation to an api route", { fetchSite: "none", fetchMode: "navigate" }, false, false],
  ["none without navigate mode", { fetchSite: "none", fetchMode: "cors" }, true, false],
  ["none on a POST", { method: "POST", fetchSite: "none", fetchMode: "navigate" }, true, false],
  ["same-origin navigation (reload)", { fetchSite: "same-origin", fetchMode: "navigate" }, true, true],
  ["cross-site navigation to the page", { fetchSite: "cross-site", fetchMode: "navigate" }, true, false],
  ["localhost Host with matching Origin", { method: "POST", host: "localhost:4517", origin: "http://localhost:4517" }, false, true],
  ["Host without a port and matching Origin", { method: "POST", host: "localhost", origin: "http://localhost" }, false, true],
]

test.each(cases)("%s", (_label, request, navigable, expected) => {
  const full: RequestOrigin = { method: "GET", host: HOST, origin: undefined, fetchSite: undefined, fetchMode: undefined, ...request }
  expect(isSameOrigin(full, navigable)).toBe(expected)
})
