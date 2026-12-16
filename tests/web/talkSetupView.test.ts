import { expect, test } from "vitest"
import { autoDownload, talkSaves, talkSetupPhase, talkStatusText, talkSwitchOn } from "../../web/src/talkSetupView.js"
import { NO_DOWNLOAD, type DownloadStatus } from "../../web/src/voiceDownload.js"
import { VOICE_SERVER_OFF, type VoiceServer } from "../../web/src/voiceServer.js"

const known: VoiceServer = { ...VOICE_SERVER_OFF, known: true }
const both: VoiceServer = { ...known, talkOn: true, voiceOn: true }
const ready: DownloadStatus = { phase: "ready", done: 1, total: 1, error: null }
const failed: DownloadStatus = { phase: "failed", done: 0, total: 1, error: "x" }

test("the one switch is on only with Talk and voice input both on", () => {
  expect(talkSwitchOn(known)).toBe(false)
  expect(talkSwitchOn({ ...known, talkOn: true })).toBe(false)
  expect(talkSwitchOn(both)).toBe(true)
})

test("turning it on saves voice input last, since that save reloads the page", () => {
  expect(talkSaves(true, known)).toEqual(["talkOn", "voiceOn"])
  expect(talkSaves(true, { ...known, voiceOn: true })).toEqual(["talkOn"])
  expect(talkSaves(false, both)).toEqual(["talkOn", "voiceOn"])
  expect(talkSaves(false, known)).toEqual([])
})

test("with Talk on, the speech model downloads by itself once; a failure waits for Try again", () => {
  expect(talkSetupPhase(VOICE_SERVER_OFF, null)).toBe("unknown")
  expect(talkSetupPhase(known, NO_DOWNLOAD)).toBe("off")
  expect(autoDownload(talkSetupPhase(known, NO_DOWNLOAD), NO_DOWNLOAD)).toBe(false)
  expect(talkSetupPhase(both, NO_DOWNLOAD)).toBe("downloading")
  expect(autoDownload("downloading", NO_DOWNLOAD)).toBe(true)
  expect(autoDownload("downloading", null)).toBe(false)
  expect(talkSetupPhase(both, failed)).toBe("failed")
  expect(autoDownload(talkSetupPhase(both, failed), failed)).toBe(false)
  expect(talkSetupPhase(both, ready)).toBe("ready")
})

test("the status line says where speech runs", () => {
  expect(talkStatusText("ready", "kokoro", 100)).toContain("Kokoro")
  expect(talkStatusText("downloading", "browser", 40)).toContain("40%")
  expect(talkStatusText("off", "browser", 0)).toBe("")
})
