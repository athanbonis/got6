export type VoiceProblem = "denied" | "no-mic" | "download" | "load" | "unsupported" | "transcribe" | "too-long"
export type VoicePhase = "idle" | "recording" | "working"
export type MicState = "off" | "ready" | "recording" | "working"

const TEXT: Readonly<Record<VoiceProblem, string>> = {
  denied: "Got6 cannot use the microphone. Allow it in your system or browser settings.",
  "no-mic": "No microphone found. Plug one in, then try again.",
  download: "The voice model is not downloaded yet. Download it in Settings, Voice.",
  load: "The voice model would not start in this browser. Try again.",
  unsupported: "Voice input does not work in this browser.",
  transcribe: "Could not turn that into text. Try again.",
  "too-long": "The text box is full, so the transcript was not added.",
}

export function voiceProblemText(problem: VoiceProblem): string {
  return TEXT[problem]
}

// Maps a getUserMedia error name to a problem.
export function recordingProblem(errorName: string): VoiceProblem {
  if (errorName === "NotAllowedError" || errorName === "SecurityError" || errorName === "PermissionDeniedError") return "denied"
  if (errorName === "NotFoundError" || errorName === "OverconstrainedError" || errorName === "NotReadableError") return "no-mic"
  return "unsupported"
}

// Permission, missing mic, model or browser problems switch the button off; a bad clip does not.
export function micState(view: { phase: VoicePhase; problem: VoiceProblem | null }): MicState {
  if (view.phase !== "idle") return view.phase
  return view.problem === null || view.problem === "transcribe" || view.problem === "load" || view.problem === "too-long" ? "ready" : "off"
}
