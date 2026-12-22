import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App.js"
import { PhoneApp } from "./PhoneApp.js"
import { ArtifactPage } from "./ArtifactView.js"
// Lato is bundled, not loaded from a CDN, so the app works offline.
import "@fontsource/lato/400.css"
import "@fontsource/lato/700.css"
import "@fontsource/lato/900.css"
import "./styles.css"
import "./delegate.css"
import "./switchModel.css"
import "./placePicker.css"
import "./groups.css"
import "./images.css"
import "./voice.css"
import "./avatars.css"
import "./setup.css"
import "./leadDesk.css"
import "./phone.css"
import "./gatePanel.css"
import "./bottomSheet.css"
import "./topBarUsage.css"
// Last: phone rules win over every component's own.
import "./phoneLayout.css"
import { loadCustomThemes, subscribeCustom } from "./customThemesStore.js"
import { watchKeyboard } from "./phoneScreen.js"
import { applyTheme, readTheme, saveTheme, themeFromUrl } from "./theme.js"
import { withoutKey } from "./url.js"

// The server marks the page it serves on the phone listener; the desktop app never loads there.
const phoneMode = document.documentElement.dataset.got6Mode === "phone"

// The old "New lead shell" switch saved this per browser; the shell is the only look now.
try {
  window.localStorage.removeItem("got6:leadShell")
} catch {
  // Storage blocked: nothing was saved.
}

const cleanUrl = withoutKey(window.location.href)
if (cleanUrl !== null) window.history.replaceState(window.history.state, "", cleanUrl)

const themeParam = themeFromUrl(window.location.href)
if (themeParam !== null) {
  if (themeParam.theme !== null) saveTheme(themeParam.theme)
  window.history.replaceState(window.history.state, "", themeParam.cleanUrl)
}
applyTheme(themeParam?.theme ?? readTheme())
// Custom themes arrive after the first paint; the saved one is applied again once they are known.
subscribeCustom(() => applyTheme(readTheme()))
// Phones reach only the Lead's routes; custom themes stay on the computer.
if (!phoneMode) void loadCustomThemes()

watchKeyboard()

// #/artifact/<id>: one artifact on its own page (opened or screenshotted directly).
const artifactId = phoneMode ? null : /^#\/artifact\/([a-f0-9]{12})$/.exec(window.location.hash)?.[1] ?? null

const root = document.getElementById("root")
if (root) {
  createRoot(root).render(
    <StrictMode>
      {artifactId !== null ? <ArtifactPage id={artifactId} /> : phoneMode ? <PhoneApp /> : <App />}
    </StrictMode>,
  )
}
