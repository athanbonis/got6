// Takes the README screenshots from a running demo (see serve-demo.mjs). Needs playwright-core and Edge.
// Usage: node take.mjs <demo url with ?key=...> <out folder> [light|dark] [shot,shot]
import { createRequire } from "node:module"
// PW_DIR: a folder with playwright-core installed (npm i playwright-core); default is the current folder.
const { chromium } = createRequire((process.env.PW_DIR ?? process.cwd()) + "/")("playwright-core")

const [url, out, only, shots] = process.argv.slice(2)
const want = (name) => !shots || shots.split(",").includes(name)
const EDGE = process.env.EDGE_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
const browser = await chromium.launch({ executablePath: EDGE })

async function openMenuItem(page, name) {
  await page.getByRole("button", { name: /Sam Rivera/ }).first().click()
  await page.getByText(name).first().click()
  await page.waitForTimeout(1200)
}

async function shoot(theme) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme })
  await context.addInitScript((value) => localStorage.setItem("got6.theme", value), theme)
  // The demo has no setup service: answer the welcome flow with made-up check results.
  const found = { claude: "Claude Code 2.1 found", gh: "GitHub CLI found, signed in", git: "git 2.47 found", agy: "Antigravity CLI not found (optional)", codex: "Codex not found (optional)" }
  await context.route("**/api/setup/checks/*", (route) => {
    const id = route.request().url().split("/").pop()
    const ok = id !== "agy" && id !== "codex"
    return route.fulfill({ json: { id, ok, text: found[id], fix: null, command: null } })
  })
  await context.route("**/api/setup/progress", (route) => route.fulfill({ json: { steps: {}, finished: false } }))
  const page = await context.newPage()
  const snap = async (name) => {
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
  if (want("character")) await snap("character")
  if (want("settings")) {
    await page.getByRole("button", { name: "Voice input", exact: true }).click()
    await snap("settings")
  }
  if (want("themes") || want("own")) {
    await page.getByRole("button", { name: "Appearance", exact: true }).click()
    await page.waitForTimeout(800)
    if (want("themes")) await snap("themes")
    if (want("own")) {
      await page.locator("select").first().selectOption({ label: "Nord" }).catch(() => undefined)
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
    for (let step = 0; step < 2; step++) {
      await page.getByRole("button", { name: "Next", exact: true }).click()
      await page.waitForTimeout(1000)
    }
    await snap("welcome-look")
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
