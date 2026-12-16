import { expect, test } from "vitest"
import { readTailscale } from "../../web/src/phoneApi.js"
import { showsHttpWarning } from "../../web/src/phoneView.js"
import { commandStep, firewallStep, nameChanged, nameStep, phoneStep, prefillName, reachLine, tailscaleStep } from "../../web/src/serveSetupView.js"

const NAME = "studio-pc.tail4c2e.ts.net"
const arch = { platform: "linux", distro: "arch" as const, ufwOn: true }
const mac = { platform: "darwin", distro: null, ufwOn: false }
const found = { found: true, state: "running" as const, https: true, phones: [], dnsName: NAME, machine: "studio-pc", ips: ["fd7a:115c:a1e0::1", "100.101.7.22"], host: arch }
const none = { found: false, state: "missing" as const, https: false, phones: [], dnsName: null, machine: null, ips: [], host: arch }
const serveView = { on: true, mode: "tailscale-serve" as const, hostName: NAME, port: 4590 }

test("step 1 shows the machine and its IPv4 address, or how to get Tailscale", () => {
  expect(tailscaleStep(null)).toEqual({ done: false, title: "Looking for Tailscale…", line: "", command: null, link: null })
  expect(tailscaleStep(found)).toEqual({ done: true, title: "Tailscale is on this PC", line: "studio-pc · 100.101.7.22", command: null, link: null })
})

test("step 1 without Tailscale: the install command for this Linux, or the download page elsewhere", () => {
  expect(tailscaleStep(none)).toMatchObject({ done: false, title: "Install Tailscale on this PC", command: "sudo pacman -S --needed tailscale && sudo systemctl enable --now tailscaled && sudo tailscale up", link: null })
  expect(tailscaleStep({ ...none, host: { ...arch, distro: "debian" } }).command).toBe("curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up")
  expect(tailscaleStep({ ...none, host: mac })).toMatchObject({ command: null, link: { href: "https://tailscale.com/download" } })
  expect(tailscaleStep({ ...none, state: "stopped" })).toMatchObject({ title: "Tailscale is installed but not on", command: "sudo systemctl enable --now tailscaled && sudo tailscale up" })
  expect(tailscaleStep({ ...none, state: "stopped", host: mac })).toMatchObject({ command: null, line: "Open the Tailscale app and sign in." })
})

test("step 2 takes the found name, or a typed one once it is a .ts.net name", () => {
  expect(nameStep(NAME, found)).toEqual({ done: true, name: NAME, line: `Found: ${NAME}`, link: null })
  expect(nameStep(` https://Other-PC.tail4c2e.ts.net/ `, found)).toMatchObject({ done: true, name: "other-pc.tail4c2e.ts.net", line: expect.stringMatching(/^Using: other-pc/) })
  expect(nameStep("studio-pc.example.com", found)).toMatchObject({ done: false, name: null })
  expect(nameStep("", { ...found, dnsName: null })).toMatchObject({ done: false, line: expect.stringContaining("HTTPS certificates") })
})

test("step 2 waits for HTTPS certificates and links the admin page", () => {
  expect(nameStep(NAME, { ...found, https: false })).toEqual({ done: false, name: NAME, line: expect.stringContaining("HTTPS certificates"), link: { href: "https://login.tailscale.com/admin/dns", text: "Turn on HTTPS certificates" } })
  expect(prefillName({ hostName: null }, found)).toBe(NAME)
  expect(prefillName({ hostName: "saved.tail1.ts.net" }, found)).toBe("saved.tail1.ts.net")
  expect(prefillName({ hostName: null }, none)).toBe("")
})

test("step 3 shows the command only once the name is saved and on", () => {
  expect(commandStep(serveView)).toBe("tailscale serve --bg http://127.0.0.1:4590")
  expect(commandStep(serveView, "linux")).toBe("sudo tailscale serve --bg http://127.0.0.1:4590")
  expect(commandStep(serveView, "darwin")).toBe("tailscale serve --bg http://127.0.0.1:4590")
  expect(commandStep({ ...serveView, on: false })).toBeNull()
  expect(commandStep({ ...serveView, mode: "address" })).toBeNull()
  expect(commandStep({ ...serveView, port: null })).toBeNull()
  expect(nameChanged(serveView, NAME)).toBe(false)
  expect(nameChanged(serveView, "other.tail1.ts.net")).toBe(true)
  expect(nameChanged({ ...serveView, on: false }, NAME)).toBe(true)
  expect(nameChanged(serveView, null)).toBe(false)
})

test("the reach line waits, then says it answers", () => {
  expect(reachLine(NAME, null)).toEqual({ tone: "waiting", text: `Waiting for https://${NAME} to answer…` })
  expect(reachLine(NAME, { reachable: false }).tone).toBe("waiting")
  expect(reachLine(NAME, { reachable: true })).toEqual({ tone: "ok", text: `https://${NAME} answers.` })
})

test("detection reads safely; the plain-HTTP warning is for http only", () => {
  expect(readTailscale(found)).toEqual(found)
  // An older server: no state, extras or host.
  expect(readTailscale({ found: true, ips: ["1", 2] })).toEqual({ found: true, state: "running", https: false, phones: [], dnsName: null, machine: null, ips: ["1"], host: { platform: "", distro: null, ufwOn: false } })
  expect(readTailscale({ found: false, host: { platform: "linux", distro: "gentoo", ufwOn: "yes" } })).toMatchObject({ state: "missing", host: { platform: "linux", distro: null, ufwOn: false } })
  expect(readTailscale(null)).toBeNull()
  expect(showsHttpWarning("http:")).toBe(true)
  expect(showsHttpWarning("https:")).toBe(false)
})

test("step 4 is done once a phone on the account is online", () => {
  expect(phoneStep(found)).toMatchObject({ done: false })
  expect(phoneStep({ ...found, phones: [{ name: "Pixel", online: false }] }).done).toBe(false)
  expect(phoneStep({ ...found, phones: [{ name: "iPhone", online: true }] })).toEqual({ done: true, line: "iPhone is on your Tailscale." })
})

test("at home with ufw on: a rule for the address's network or the Tailscale interface; none without ufw", () => {
  expect(firewallStep("192.168.1.23", 4517, arch)).toBe("sudo ufw allow from 192.168.1.0/24 to any port 4517 proto tcp")
  expect(firewallStep("100.101.7.22", 4517, arch)).toBe("sudo ufw allow in on tailscale0 to any port 4517 proto tcp")
  expect(firewallStep("192.168.1.23", 4517, { ...arch, ufwOn: false })).toBeNull()
  expect(firewallStep("fd7a::1", 4517, arch)).toBeNull()
  expect(firewallStep(null, 4517, arch)).toBeNull()
  expect(firewallStep("192.168.1.23", 0, arch)).toBeNull()
  expect(firewallStep("192.168.1.23", 4517, null)).toBeNull()
})
