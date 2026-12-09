import { expect, test } from "vitest"
import { checkSettingValue, SETTING_DEFAULTS } from "../../src/shared/got6Settings.js"
import { orgTrustConfirm, parseRepoTrust, parseTrustedOrgs } from "../../web/src/trustedOrgsApi.js"
import { REPO_TRUST_ALL_NAME, SETTING_GROUPS } from "../../web/src/settingsRows.js"

test("a space's trust view keeps only a valid org", () => {
  expect(parseRepoTrust({ on: false, org: "acme", also: ["web", 3] })).toEqual({ on: false, org: "acme", also: ["web"] })
  expect(parseRepoTrust({ on: true })).toEqual({ on: true, org: null, also: [] })
  expect(parseRepoTrust({ on: false, org: "<b>x</b>" })).toEqual({ on: false, org: null, also: [] })
  expect(parseRepoTrust({ org: "acme" })).toBeNull()
})

test("the org list drops anything that is not an org name", () => {
  expect(parseTrustedOrgs({ orgs: ["acme", 3, "bad name", "Acme-Org"] })).toEqual(["acme", "Acme-Org"])
  expect(parseTrustedOrgs({})).toBeNull()
})

test("trust all repos is an off-by-default switch; an old stored choice reads as off", () => {
  expect(SETTING_DEFAULTS.repoTrustDefault).toBe(false)
  expect(checkSettingValue("repoTrustDefault", true)).toBe(true)
  expect(checkSettingValue("repoTrustDefault", "trusted")).toBeNull()
  const row = SETTING_GROUPS.flatMap((group) => group.rows).find((candidate) => "id" in candidate && candidate.id === "repoTrustDefault")
  expect(row).toMatchObject({ name: REPO_TRUST_ALL_NAME, kind: "switch" })
  expect(row?.note).toContain("run code on your machine")
})

test("the org confirm names the other spaces it trusts", () => {
  expect(orgTrustConfirm("acme", ["web", "docs"])).toContain("This also trusts web, docs.")
  expect(orgTrustConfirm("acme")).not.toContain("also trusts")
})
