// Takes the README screenshots from a running demo (see serve-demo.mjs). Needs playwright-core and a Chromium-based browser.
// Usage: node take.mjs <demo url with ?key=...> <out folder> [light|dark|all] [shot,shot]
// Shots: lead (hero: Lead chat, a card in the deck, the projects sidebar), space, character, settings, themes, welcome.
import { createRequire } from "node:module"
// PW_DIR: a folder with playwright-core installed (npm i playwright-core); default is the current folder.
const req = createRequire((process.env.PW_DIR ?? process.cwd()) + "/")
let pw
try { pw = req("playwright-core") } catch { pw = req("playwright") }
const { chromium } = pw

const [url, out, only, shots] = process.argv.slice(2)
const want = (name) => !shots || shots.split(",").includes(name)
// BROWSER_PATH (or EDGE_PATH / CHROME_PATH): the browser to drive; default is Chromium on Linux, Edge on Windows.
const EDGE = process.env.BROWSER_PATH ?? process.env.EDGE_PATH ?? process.env.CHROME_PATH ?? (process.platform === "win32" ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : "/usr/bin/chromium")
const browser = await chromium.launch({ executablePath: EDGE })

async function openMenuItem(page, name) {
  await page.getByRole("button", { name: /Sam Rivera|^SR$/ }).first().click()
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
  const gone = { kind: "not_installed" }
  const sources = { herdr: gone, orca: gone, tmux: gone, git: { kind: "found", count: projects.length }, history: gone }
  // The projects answer is one JSON line per source that finishes; the last says done.
  await context.route("**/api/setup/projects", (route) => route.fulfill({ contentType: "application/x-ndjson", body: `${JSON.stringify({ projects, sources, notes: [], done: true })}\n` }))
  // Which agents: Claude and Codex found, the rest not installed (made-up).
  const agent = (id, label, found) => ({
    id, label, kind: "agent", state: found ? "ready" : "missing", text: found ? `${label} found.` : `${label} is not installed.`, fix: null, command: null, link: null, login: found ? true : null,
    facts: { canLead: true, hasGot6Tools: true, leadHeld: false, readOnly: false, beta: false, honours: [] }, limits: [], provider: null,
  })
  await context.route("**/api/setup/choices", (route) => route.fulfill({ json: { choices: [agent("claude", "Claude Code", true), agent("codex", "Codex", true), agent("agy", "Antigravity", false), agent("kimi", "Kimi", false), agent("grok", "Grok", false)], picks: ["claude"] } }))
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
    await page.getByRole("button", { name: section, exact: true }).first().click()
    await page.waitForTimeout(800)
  }
  await page.goto(url)
  await page.waitForTimeout(2500)

  // lead: the hero. The Lead chat, the deck with the merge question, the projects sidebar.
  if (want("lead")) {
    // The deck opens on the first card; page on to the merge question (a card with real options).
    for (let n = 0; n < 12 && !(await page.getByText("Will you merge it?").first().isVisible()); n++) {
      await page.getByRole("button", { name: "Next decision" }).click()
      await page.waitForTimeout(400)
    }
    await page.waitForTimeout(800)
    await snap("lead")
  }
  // space: one project, its agents' messages and the cards that wait for the owner.
  if (want("space")) {
    await page.getByRole("button", { name: /^payments/ }).last().click()
    await page.waitForTimeout(1500)
    await page.getByRole("button", { name: /latest|Jump/i }).first().click({ timeout: 1500 }).catch(() => undefined)
    await snap("space")
    await page.goBack()
    await page.waitForTimeout(800)
  }

  // Settings, Lead: Wingman mode picked.
  if (want("character")) {
    await settings("Lead")
    await page.getByRole("button", { name: /Wingman/ }).click()
    await page.waitForTimeout(600)
    await page.getByText("Character mode", { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: "start" }))
    await snap("character")
    await page.getByRole("button", { name: "Back to chat" }).click().catch(() => page.goBack())
    await page.waitForTimeout(800)
  }
  if (want("settings")) {
    await settings("Voice")
    await page.getByText("Advanced: speech model", { exact: false }).first().click().catch(() => undefined)
    await snap("settings")
  }
  if (want("themes")) {
    await page.getByRole("button", { name: "Appearance", exact: true }).click().catch(async () => { await settings("Appearance") })
    await page.waitForTimeout(800)
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll("*").forEach((el) => { if (el.scrollTop > 0) el.scrollTop = 0 }) })
    await snap("themes")
  }
  if (want("welcome")) {
    await openMenuItem(page, /^Setup/)
    await snap("welcome")
  }
  await context.close()
}

for (const theme of ["light", "dark"]) if (only === undefined || only === "all" || only === theme) await shoot(theme)
await browser.close()
