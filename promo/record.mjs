// Films every scene into out/clips/<id>.mp4 and renders the captions to out/captions/*.png.
// Starts promo/server.ts (invented data, fake engine) and drives it with Playwright's Chromium.
// Usage: node record.mjs [scene ids...]   (no ids: all scenes)
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import ffmpegPath from "ffmpeg-static"
import { FPS, HEIGHT, SCENES, TAGLINE, WIDTH } from "./scenes.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..")
const OUT = path.join(HERE, "out")
const CLIPS = path.join(OUT, "clips")
const CAPTIONS = path.join(OUT, "captions")
// Playwright's own Chromium, kept inside promo/ (see README).
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(HERE, ".browsers")
const { chromium } = await import("playwright")

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const pageUrl = (name, query = {}) => `${pathToFileURL(path.join(HERE, "pages", name)).href}?${new URLSearchParams(query)}`

function startServer() {
  if (!existsSync(path.join(ROOT, "dist", "web", "index.html"))) throw new Error("No web build: run pnpm build:web in the repo root (build.mjs does it).")
  const tsx = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs")
  const child = spawn(process.execPath, [tsx, path.join(HERE, "server.ts")], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] })
  return new Promise((resolve, reject) => {
    let text = ""
    child.stdout.on("data", (chunk) => {
      text += chunk
      const match = /READY (\S+)/.exec(text)
      if (match) resolve({ url: match[1], stop: () => child.kill() })
    })
    child.on("exit", (code) => reject(new Error(`promo server stopped (${code})`)))
  })
}

// A visible pointer for the video; headless Chromium draws none. Lives outside #root so zooms leave it alone.
const CURSOR_SCRIPT = `
addEventListener("DOMContentLoaded", () => {
  const c = document.createElement("div")
  c.id = "promo-cursor"
  c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 9.5-6.6 1.4 3.9 7.6-2.9 1.5-3.9-7.6L4 19z" fill="#0f1e2b" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><i></i>'
  Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", opacity: "0", transition: "opacity .25s", willChange: "transform" })
  const ring = c.querySelector("i")
  Object.assign(ring.style, { position: "absolute", left: "-14px", top: "-14px", width: "28px", height: "28px", borderRadius: "50%", background: "rgb(63 204 166 / .45)", transform: "scale(0)", transition: "transform .35s, opacity .35s", opacity: "0" })
  document.documentElement.appendChild(c)
  addEventListener("mousemove", (e) => { c.style.opacity = "1"; c.style.transform = "translate(" + e.clientX + "px," + e.clientY + "px)" }, true)
  addEventListener("mousedown", () => { ring.style.transition = "none"; ring.style.transform = "scale(.4)"; ring.style.opacity = "1"; requestAnimationFrame(() => { ring.style.transition = "transform .4s, opacity .4s"; ring.style.transform = "scale(1.6)"; ring.style.opacity = "0" }) }, true)
})`

// Films whatever happens on the page while act() runs, as JPEG frames from the screencast.
async function film(page, id, act, tailMs = 400) {
  const dir = path.join(OUT, "frames", id)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = path.join(dir, `f${String(frames.length).padStart(5, "0")}.jpg`)
    writeFileSync(file, Buffer.from(data, "base64"))
    frames.push({ file, at: metadata.timestamp })
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined)
  })
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 })
  // Nudge one frame out so the clip starts on the current picture.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(undefined))))
  const startedAt = Date.now() / 1000
  // act(mark): mark("reply") notes when something happened, for caption times and holds in scenes.mjs.
  const noted = {}
  await act((name) => {
    noted[name] = Date.now() / 1000
  })
  await sleep(tailMs)
  const endedAt = Date.now() / 1000
  await cdp.send("Page.stopScreencast")
  await cdp.detach()
  if (frames.length === 0) throw new Error(`${id}: no frames`)
  const zero = Math.min(frames[0].at, startedAt)
  const marks = Object.fromEntries(Object.entries(noted).map(([name, at]) => [name, Number((at - zero).toFixed(3))]))
  mkdirSync(CLIPS, { recursive: true })
  writeFileSync(path.join(CLIPS, `${id}.json`), `${JSON.stringify({ marks, seconds: Number((endedAt - zero).toFixed(3)) }, null, 2)}\n`)
  // Variable frame times to a constant-rate clip.
  const lines = ["ffconcat version 1.0"]
  frames.forEach((frame, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].at : endedAt
    const from = i === 0 ? Math.min(frame.at, startedAt) : frame.at
    lines.push(`file '${path.basename(frame.file)}'`, `duration ${Math.max(0.001, next - from).toFixed(4)}`)
  })
  lines.push(`file '${path.basename(frames.at(-1).file)}'`)
  writeFileSync(path.join(dir, "list.txt"), `${lines.join("\n")}\n`)
  mkdirSync(CLIPS, { recursive: true })
  const clip = path.join(CLIPS, `${id}.mp4`)
  const result = spawnSync(ffmpegPath, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "list.txt", "-vf", `fps=${FPS},scale=${WIDTH}:${HEIGHT}:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-preset", "medium", "-crf", "14", clip], { cwd: dir, stdio: "inherit" })
  if (result.status !== 0) throw new Error(`${id}: ffmpeg failed`)
  rmSync(dir, { recursive: true, force: true })
  console.log(`${id}: ${frames.length} frames, ${(endedAt - startedAt).toFixed(1)} s -> ${path.relative(HERE, clip)}`)
}

// Pointer helpers: eased moves, so the cursor glides.
const pointer = { x: 640, y: 400 }
async function glide(page, x, y, ms = 650) {
  // Paced by the clock, so a slow mouse event never makes the move longer than ms.
  const from = { ...pointer }
  const start = Date.now()
  for (;;) {
    const t = Math.min(1, (Date.now() - start) / ms)
    const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
    await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e)
    if (t >= 1) break
    await sleep(12)
  }
  pointer.x = x
  pointer.y = y
}
async function glideTo(page, locator, ms) {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`not on screen: ${locator}`)
  await glide(page, box.x + box.width / 2, box.y + box.height / 2, ms)
}
async function clickOn(page, locator, ms) {
  await glideTo(page, locator, ms)
  await sleep(120)
  await page.mouse.down()
  await sleep(70)
  await page.mouse.up()
}
const type = (page, text, delay = 38) => page.keyboard.type(text, { delay })
async function clearBox(page) {
  await page.keyboard.press("Control+A")
  await page.keyboard.press("Backspace")
}

// Zooms the app (#root) towards a point, in CSS pixels; scale 1 goes back. The pointer stays outside it.
async function zoom(page, scale, x, y, ms) {
  await page.evaluate(({ scale, x, y, ms }) => {
    const root = document.getElementById("root")
    root.style.transformOrigin = `${x}px ${y}px`
    root.style.transition = `transform ${ms}ms cubic-bezier(.45,0,.25,1)`
    root.style.transform = scale === 1 ? "scale(1)" : `scale(${scale})`
  }, { scale, x, y, ms })
}
async function unzoom(page) {
  await page.evaluate(() => {
    const root = document.getElementById("root")
    root.style.transition = "none"
    root.style.transform = "none"
  })
}

// Scrolls the scrollable box around an element by dy, eased, over ms.
async function smoothScroll(page, selector, dy, ms) {
  await page.evaluate(({ selector, dy, ms }) => new Promise((resolve) => {
    let box = document.querySelector(selector)
    // The large dialog clips its content (overflow: hidden), but scrollTop still moves it.
    while (box && !(box.scrollHeight > box.clientHeight && (/(auto|scroll)/.test(getComputedStyle(box).overflowY) || box.classList.contains("dialog")))) box = box.parentElement
    box ??= document.scrollingElement
    const from = box.scrollTop
    const start = performance.now()
    const step = (now) => {
      const t = Math.min(1, (now - start) / ms)
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
      box.scrollTop = from + dy * e
      if (t < 1) requestAnimationFrame(step)
      else resolve(undefined)
    }
    requestAnimationFrame(step)
  }), { selector, dy, ms })
}

async function go(page, base, hash) {
  await page.goto(`${base.split("#")[0]}${hash}`)
  // A hash-only change keeps the page; reload so each scene starts scrolled to the top, with no zoom left over.
  await page.reload()
  await page.waitForSelector("#root *")
  await sleep(1200)
}

// The scenes: setup runs before filming, act is filmed.
const SCRIPTS = {
  async hook({ html }) {
    await html.goto(pageUrl("hook.html"))
    await html.evaluate(() => document.fonts.ready)
    await film(html, "hook", () => sleep(5600), 0)
  },

  async today({ page, base }) {
    await go(page, base, "#/today")
    await film(page, "today", async () => {
      const head = await page.locator("h1").first().boundingBox()
      await zoom(page, 1.22, head ? head.x + 120 : 400, head ? head.y + 40 : 140, 2400)
      await sleep(2500)
      await zoom(page, 1, 640, 140, 700)
      await sleep(300)
      await smoothScroll(page, "h1", 620, 1500)
      await sleep(1400)
    })
    await unzoom(page)
  },

  async job({ page, base }) {
    await go(page, base, "#/space/w3")
    await glide(page, 900, 600, 10)
    await film(page, "job", async (mark) => {
      await clickOn(page, page.locator(".composer-input").last(), 700)
      await sleep(200)
      await type(page, "@che", 90)
      await sleep(600)
      await page.keyboard.press("Enter")
      await sleep(150)
      await type(page, "Add a loading state to the Pay button.", 34)
      await sleep(350)
      await page.keyboard.press("Enter")
      await glide(page, 160, 650, 700)
      const reply = page.locator("li.msg", { hasText: "can't be clicked twice" })
      await reply.waitFor({ timeout: 10_000 })
      mark("reply")
      await sleep(700)
      // A 👍 on the reply: "go ahead".
      await glideTo(page, reply.locator("p, div").first(), 600)
      await sleep(250)
      await clickOn(page, reply.getByRole("button", { name: "Go ahead" }), 450)
      mark("thumb")
      await glide(page, 160, 650, 600)
      await sleep(1600)
    })
  },

  async allow({ page, base }) {
    await go(page, base, "#/space/w1")
    await glide(page, 900, 300, 10)
    await film(page, "allow", async (mark) => {
      await sleep(300)
      await clickOn(page, page.getByRole("button", { name: "Allow" }), 800)
      await glide(page, 160, 660, 800)
      await page.getByText("It now uses a fixed one").waitFor({ timeout: 10_000 })
      mark("reply")
      await sleep(2400)
    })
  },

  async steps({ page, base }) {
    await go(page, base, "#/space/w1")
    const message = page.locator("li.msg", { hasText: "PR's up" })
    await message.scrollIntoViewIfNeeded()
    await smoothScroll(page, "li.msg", -40, 10)
    await glide(page, 760, 420, 10)
    const team = page.locator("button.helpers-chip", { hasText: "3 sub-agents" })
    await film(page, "steps", async (mark) => {
      // The lead and its team in the sidebar, close up.
      const box = await team.boundingBox()
      await zoom(page, 1.6, 10, box ? box.y : 500, 1200)
      await sleep(1700)
      await clickOn(page, team, 700)
      mark("team")
      await glide(page, 760, 140, 500)
      await sleep(1700)
      await zoom(page, 1, 10, box ? box.y : 500, 700)
      await sleep(750)
      await glideTo(page, message.locator("p, div").first(), 600)
      await sleep(200)
      await clickOn(page, message.getByText("What it did"), 450)
      await page.locator(".what-it-did").waitFor()
      mark("steps")
      await glide(page, 1100, 420, 600)
      await sleep(2800)
    })
    await unzoom(page)
    await page.getByRole("button", { name: "Close" }).click().catch(() => undefined)
  },

  async people({ page, base }) {
    await go(page, base, "#/space/w1")
    await glide(page, 900, 400, 10)
    const profile = page.getByRole("button", { name: /Profile and settings/ })
    await film(page, "people", async (mark) => {
      await clickOn(page, profile, 700)
      await sleep(350)
      await clickOn(page, page.getByText("People (beta)…"), 450)
      await sleep(1400)
      mark("rae")
      await clickOn(page, page.getByRole("button", { name: "Rae", exact: true }), 500)
      await page.locator(".people-memory").waitFor()
      await sleep(600)
      await smoothScroll(page, ".people-spaces", 330, 1100)
      await glide(page, 640, 560, 400)
      await sleep(1400)
      await page.keyboard.press("Escape")
      await sleep(200)
      mark("invite")
      await clickOn(page, page.locator(".composer-input").last(), 450)
      await sleep(100)
      await type(page, "$invite @Rae review the auth PR", 30)
      await sleep(300)
      await page.keyboard.press("Enter")
      await glide(page, 760, 300, 600)
      await page.getByText("token check skips expired keys").waitFor({ timeout: 10_000 })
      mark("reply")
      await sleep(2800)
    })
  },

  async extensions({ page, base }) {
    await go(page, base, "#/today")
    await glide(page, 900, 400, 10)
    const profile = page.getByRole("button", { name: /Profile and settings/ })
    await film(page, "extensions", async (mark) => {
      await clickOn(page, profile, 700)
      await sleep(350)
      await clickOn(page, page.getByText("Extensions (beta)…"), 450)
      await sleep(700)
      await clickOn(page, page.getByPlaceholder("Full path to a folder with extension.json"), 500)
      await type(page, "C:\\Got6\\extensions\\release-train", 28)
      await sleep(250)
      await clickOn(page, page.getByRole("button", { name: "Check", exact: true }), 450)
      await page.getByText("What it runs").waitFor()
      mark("confirm")
      await glide(page, 300, 300, 500)
      await sleep(1700)
      await clickOn(page, page.getByRole("button", { name: "Yes, install" }), 600)
      await page.getByRole("button", { name: "Yes, install" }).waitFor({ state: "detached" })
      await sleep(600)
      await clickOn(page, page.getByRole("button", { name: "Close", exact: true }), 500)
      mark("closed")
      await sleep(400)
      // The panel's last item; scrolled so the whole panel sits mid-screen.
      const item = page.getByText("Install page for Node 22")
      await item.waitFor({ timeout: 10_000 })
      const box = await item.boundingBox()
      await glide(page, 1000, 650, 300)
      if (box) await smoothScroll(page, "h1", box.y - 470, 1300)
      mark("panel")
      await sleep(2400)
    })
  },

  async chats({ page, base }) {
    await go(page, base, "#/today")
    await glide(page, 900, 300, 10)
    await film(page, "chats", async (mark) => {
      await clickOn(page, page.getByRole("button", { name: "Answer api-refactor" }), 700)
      await sleep(450)
      await clickOn(page, page.getByRole("button", { name: "Answer test-fixer" }), 600)
      await sleep(500)
      const chat = page.locator("[aria-label='Chat with api-refactor']").first()
      await clickOn(page, chat.locator(".composer-input"), 600)
      await type(page, "Keep it as a redirect for one release.", 28)
      await sleep(300)
      await page.keyboard.press("Enter")
      await glide(page, 300, 600, 600)
      await chat.getByText("now redirects").waitFor({ timeout: 10_000 })
      mark("reply")
      await sleep(2400)
    })
    for (const name of ["api-refactor", "test-fixer"]) await page.getByRole("button", { name: `Close chat with ${name}` }).first().click().catch(() => undefined)
  },

  async newagent({ page, base }) {
    await go(page, base, "#/space/w1")
    await glide(page, 700, 500, 10)
    // A <select> opens as a native popup the screencast can't see, so the lists are shown open in place.
    const showList = (label, open) => page.evaluate(({ label, open }) => {
      const field = [...document.querySelectorAll(".dialog label")].find((l) => l.textContent === label)
      const select = field && document.getElementById(field.htmlFor)
      if (select) select.size = open ? select.options.length : 0
    }, { label, open })
    await film(page, "newagent", async () => {
      await clickOn(page, page.getByText("+ New agent"), 700)
      await page.locator(".kind-choices").waitFor()
      await glideTo(page, page.locator(".kind-choices"), 600)
      await sleep(1100)
      await showList("Model", true)
      await sleep(400)
      await clickOn(page, page.locator(".dialog select option", { hasText: "Opus 5.5" }), 600)
      await sleep(500)
      await showList("Model", false)
      // Effort sits near the bottom edge: point at it and set it without opening its list.
      const effort = page.getByLabel("Effort", { exact: true })
      await glideTo(page, effort, 500)
      await sleep(200)
      await effort.selectOption("high")
      await sleep(1500)
    })
    await page.keyboard.press("Escape")
  },

  async screen({ page, base }) {
    await go(page, base, "#/space/w1")
    await glide(page, 760, 420, 10)
    await film(page, "screen", async (mark) => {
      const name = page.getByText("db-migrator", { exact: true }).first()
      const button = page.locator(".agent-card").getByRole("button", { name: "See its screen" })
      // The hover card can miss a first hover; try again from a little off the name.
      for (let tries = 0; tries < 3; tries++) {
        await glideTo(page, name, tries === 0 ? 700 : 300)
        const shown = await button.waitFor({ timeout: 2000 }).then(() => true, () => false)
        if (shown) break
        await glide(page, pointer.x + 120, pointer.y - 60, 200)
      }
      await sleep(500)
      const box = await button.boundingBox()
      if (!box) throw new Error("screen: the hover card did not open")
      // Straight onto the button, quickly, before the card closes; then click where it was.
      await glide(page, box.x + box.width / 2, box.y + box.height / 2, 280)
      await sleep(120)
      await page.mouse.down()
      await sleep(70)
      await page.mouse.up()
      await page.getByText("db-migrator's screen").waitFor({ timeout: 5000 })
      mark("open")
      await glide(page, 1150, 400, 600)
      await sleep(4600)
    })
    await page.keyboard.press("Escape")
  },

  async pickers({ page, base }) {
    await go(page, base, "#/space/w3")
    await glide(page, 900, 500, 10)
    await film(page, "pickers", async () => {
      await clickOn(page, page.locator(".composer-input").last(), 600)
      await sleep(150)
      await type(page, "$")
      await sleep(1400)
      await clearBox(page)
      await type(page, "!git log --oneline -5", 40)
      await sleep(300)
      await page.keyboard.press("Enter")
      await page.getByText("Move refunds into their own service").first().waitFor({ timeout: 10_000 })
      await sleep(2000)
    })
  },

  async end({ html }) {
    await html.goto(pageUrl("end.html", { tagline: TAGLINE }))
    await html.evaluate(() => document.fonts.ready)
    await film(html, "end", () => sleep(5300), 0)
  },

  // Three clean 1920x1080 stills for chat posts (no captions, no pointer): out/stills/*.png.
  // Run on a fresh server ("node record.mjs stills"), since it needs the Allow card still waiting.
  async stills({ page, base }) {
    const dir = path.join(OUT, "stills")
    mkdirSync(dir, { recursive: true })
    const still = async (name) => {
      await page.mouse.move(1270, 715)
      await page.evaluate(() => document.getElementById("promo-cursor")?.remove())
      await sleep(400)
      await page.screenshot({ path: path.join(dir, name) })
      console.log(`still: out/stills/${name}`)
    }
    // A space: an @mention, its reply with a 👍, and the Allow/Deny card below.
    await go(page, base, "#/space/w1")
    await page.locator(".composer-input").last().click()
    await type(page, "@api-refactor Keep it as a redirect for one release.", 10)
    await page.keyboard.press("Enter")
    const reply = page.locator("li.msg", { hasText: "now redirects" })
    await reply.waitFor({ timeout: 10_000 })
    await reply.hover()
    await reply.getByRole("button", { name: "Go ahead" }).click()
    await sleep(2500)
    await still("space-reply-allow.png")
    // Today with two chat windows open, scrolled so the sticky bar shows.
    await go(page, base, "#/today")
    await page.getByRole("button", { name: "Answer test-fixer" }).click()
    await sleep(500)
    await page.locator("button.today-row", { hasText: "db-migrator" }).click()
    await sleep(800)
    await smoothScroll(page, "h1", 260, 300)
    await sleep(800)
    await still("today-chats.png")
    // "See its screen" on the busy agent.
    await go(page, base, "#/space/w1")
    await page.getByText("db-migrator", { exact: true }).first().hover()
    const button = page.locator(".agent-card").getByRole("button", { name: "See its screen" })
    await button.waitFor()
    const box = await button.boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.getByText("db-migrator's screen").waitFor()
    await sleep(7000)
    await still("see-its-screen.png")
  },
}

async function renderCaptions(browser) {
  mkdirSync(CAPTIONS, { recursive: true })
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
  for (const scene of SCENES) {
    for (const [index, [text, , , place]] of scene.captions.entries()) {
      await page.goto(pageUrl("caption.html", { text, place: place ?? "bottom" }))
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: path.join(CAPTIONS, `${scene.id}-${index}.png`), omitBackground: true })
    }
  }
  await page.close()
}

const wanted = process.argv.slice(2)
const ids = wanted.length > 0 ? wanted : SCENES.map((scene) => scene.id)
const server = await startServer()
const browser = await chromium.launch()
try {
  await renderCaptions(browser)
  // The app at 1280x720 CSS pixels, filmed at 1.5x: 1920x1080 with larger, crisper text.
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: WIDTH / 1280, colorScheme: "light", reducedMotion: "no-preference" })
  await context.addInitScript(CURSOR_SCRIPT)
  const page = await context.newPage()
  const html = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
  await page.goto(server.url)
  await sleep(1500)
  for (const id of ids) {
    if (!SCRIPTS[id]) throw new Error(`unknown scene: ${id}`)
    await SCRIPTS[id]({ page, html, base: page.url() })
  }
} finally {
  await browser.close()
  server.stop()
}
