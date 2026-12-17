// Takes the README screenshots from a running demo (see serve-demo.mjs). Needs playwright-core and Edge.
// Usage: node take.mjs <demo url with ?key=...> <out folder> [light|dark] [shot,shot]
import { createRequire } from "node:module"
// PW_DIR: a folder with playwright-core installed (npm i playwright-core); default is the current folder.
const req = createRequire((process.env.PW_DIR ?? process.cwd()) + "/")
let pw
try { pw = req("playwright-core") } catch { pw = req("playwright") }
const { chromium } = pw

const [url, out, only, shots] = process.argv.slice(2)
const want = (name) => !shots || shots.split(",").includes(name)
const EDGE = process.env.EDGE_PATH ?? process.env.CHROME_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
const browser = await chromium.launch({ executablePath: EDGE })

async function openMenuItem(page, name) {
  await page.getByRole("button", { name: /Sam Rivera/ }).first().click()
  await page.getByText(name).first().click()
  await page.waitForTimeout(1200)
}

async function shoot(theme) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme })
  await context.addInitScript((value) => localStorage.setItem("got6.theme", value), theme)
  // The demo has no setup service: answer Setup with made-up checks and projects.
  const needed = ["claude", "gh", "git"]
  await context.route("**/api/setup/checks/*", (route) => {
    const id = route.request().url().split("/").pop()
    const ready = needed.includes(id)
    return route.fulfill({ json: { id, state: ready ? "ready" : "missing", optional: !ready, ok: true, text: `${id} ${ready ? "found" : "not found"}.`, fix: null, command: null, link: null, account: null } })
  })
  const projects = ["web-shop", "mobile-app", "billing-api", "docs-site", "landing-page"].map((name, n) => ({
    name, repo: `acme/${name}`, folder: `/home/sam/Work/${name}`, lastUsed: Date.now() - n * 3_600_000, seen: [], notes: [], state: "new", source: "git", place: null, chips: [], fold: null,
  }))
  await context.route("**/api/setup/projects", (route) => route.fulfill({ json: { projects, notes: [] } }))
  await context.route("**/api/setup/progress", (route) => route.fulfill({ json: { steps: {}, finished: false } }))
  // The demo has no lead-engine or style-notes service either: answer with made-up data.
  await context.route("**/api/lead-desk/engine", (route) => route.fulfill({ json: {
    choice: null,
    effective: { ok: true, run: { kind: "claude", provider: null, model: null, automatic: true } },
    choices: [{ kind: "claude", provider: null, label: "Claude", canLead: true, ready: true, login: true, held: false }],
    providers: [],
    connectors: null,
  } }))
  await context.route("**/api/style-notes", (route) => route.fulfill({ json: { text: "" } }))
  await context.route("**/api/low-resources", (route) => route.fulfill({ json: { line: null } })) // the real load of the machine taking the shots
  const page = await context.newPage()
  const snap = async (name) => {
    await page.mouse.move(1430, 890) // no row hovered
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${out}/${name}-${theme}.png` })
  }
  const settings = async (section) => {
    await openMenuItem(page, "Settings")
    await page.getByRole("button", { name: section, exact: true }).nth(section === "Lead" ? 1 : 0).click()
    await page.waitForTimeout(800)
  }
  await page.goto(url)
  await page.waitForTimeout(2500)

  // Setup: lead in Wingman mode.
  await settings("Lead")
  await page.getByRole("button", { name: /Wingman/ }).click()
  await page.waitForTimeout(600)
  // settings: the top of the Lead page, Wingman picked so a tone tile is lit.
  if (want("settings")) await snap("settings")
  // character: the Character mode section (tiles and the sample) scrolled to the top.
  if (want("character")) {
    await page.getByText("Character mode", { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: "start" }))
    await snap("character")
  }
  if (want("themes") || want("own")) {
    await page.getByRole("button", { name: "Appearance", exact: true }).click()
    await page.waitForTimeout(800)
    // The page stays scrolled from the character shot: back to the top for the gallery.
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll("*").forEach((el) => { if (el.scrollTop > 0) el.scrollTop = 0 }) })
    if (want("themes")) await snap("themes")
    if (want("own")) {
      await page.getByText("Make your own").waitFor()
      await page.locator("select").first().selectOption({ label: "Nord" })
      await page.waitForTimeout(500)
      await page.getByPlaceholder("Name").or(page.locator("input[type=text]").last()).first().fill("Harbour").catch(() => undefined)
      await page.getByText("Make your own").scrollIntoViewIfNeeded()
      await page.evaluate(() => document.querySelectorAll("*").forEach((el) => { if (el.scrollHeight > el.clientHeight + 50 && getComputedStyle(el).overflowY !== "visible") el.scrollTop += 560 }))
      await snap("own")
    }
  }
  await page.getByRole("button", { name: "Back to chat" }).click()
  await page.waitForTimeout(1000)

  if (want("lead")) {
    await page.getByRole("button", { name: "Lead", exact: true }).first().click()
    await page.waitForTimeout(800)
    await snap("lead")
  }
  if (want("slash")) {
    await page.locator("textarea.composer-input").click()
    await page.keyboard.type("/")
    await snap("slash")
    await page.keyboard.press("Backspace")
  }
  if (want("space")) {
    await page.getByRole("button", { name: "Spaces" }).first().click()
    await page.waitForTimeout(800)
    await page.getByText("payments", { exact: true }).first().click()
    await page.waitForTimeout(1500)
    await snap("space")
  }
  if (want("welcome")) {
    await openMenuItem(page, /^Setup/)
    await snap("welcome")
    await page.keyboard.press("Escape")
  }
  if (want("whats-new")) {
    await openMenuItem(page, "What's new")
    await snap("whats-new")
  }
  await context.close()
}

for (const theme of ["light", "dark"]) if (only === undefined || only === "all" || only === theme) await shoot(theme)
await browser.close()
