// Settings > Voice, the one Talk switch: what the card shows, from the two Got6 settings it sets and the speech
// model's download. Pure; TalkSetup.tsx carries it out.
import type { DownloadStatus } from "./voiceDownload.js"
import type { VoiceServer } from "./voiceServer.js"

export type TalkSetupPhase = "unknown" | "off" | "downloading" | "failed" | "ready"

export function talkSetupPhase(server: VoiceServer, download: DownloadStatus | null): TalkSetupPhase {
  if (!server.known) return "unknown"
  if (!server.talkOn || !server.voiceOn) return "off"
  if (download === null) return "downloading"
  if (download.phase === "ready") return "ready"
  if (download.phase === "failed") return "failed"
  return "downloading"
}

// The switch is on only when both settings are; turning it on sets both.
export function talkSwitchOn(server: VoiceServer): boolean {
  return server.talkOn && server.voiceOn
}

// Talk first, voice input last: voice input on reloads the page (the speech runtime's policy), so it must be the
// last save. Off turns both off; Read aloud buttons keep working either way.
export function talkSaves(on: boolean, server: VoiceServer): readonly ("talkOn" | "voiceOn")[] {
  const order = ["talkOn", "voiceOn"] as const
  return order.filter((id) => server[id] !== on)
}

// Start the download by itself only when Talk is on and nothing is there yet (a failure waits for Try again).
export function autoDownload(phase: TalkSetupPhase, download: DownloadStatus | null): boolean {
  return phase === "downloading" && download !== null && download.phase === "none"
}

export function talkStatusText(phase: TalkSetupPhase, voice: "browser" | "kokoro", percent: number): string {
  const speaking = voice === "kokoro" ? "speaking with Kokoro" : "speaking with this computer's voice"
  if (phase === "downloading") return `Getting the speech model ready: ${percent}%. You can leave this page.`
  if (phase === "failed") return "Could not download the speech model."
  if (phase === "ready") return `Ready. Listening on this computer, ${speaking}. Press Talk on the Lead page.`
  return ""
}
