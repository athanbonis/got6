// Which voice reads a reply, and what Settings says about it. Pure: the page passes in what it found.

export interface GpuInfo {
  webgpu: boolean
  shaderF16: boolean
}

// Kokoro runs on WebGPU only (on WASM it was 4 to 8 times slower than speech): fp16 when the GPU has shader-f16.
export function kokoroDtype(gpu: GpuInfo): "fp16" | "fp32" | null {
  if (!gpu.webgpu) return null
  return gpu.shaderF16 ? "fp16" : "fp32"
}

// Seconds of work per second of speech, measured after a silent warm-up. Above this, speech would stall between
// sentences on this computer, so the browser voice reads instead.
export const MAX_KOKORO_RTF = 0.9

export function kokoroFastEnough(rtf: number): boolean {
  return Number.isFinite(rtf) && rtf > 0 && rtf <= MAX_KOKORO_RTF
}

export type KokoroState =
  | { phase: "idle" }
  | { phase: "no-webgpu" }
  | { phase: "not-downloaded" }
  | { phase: "loading" }
  | { phase: "ready"; rtf: number }
  | { phase: "slow"; rtf: number }
  | { phase: "failed" }

export type EngineChoice = "browser" | "kokoro"

// Kokoro when it is chosen, loaded and fast enough (or the owner chose "Use Kokoro anyway" after a slow check), and
// the reply is in English; else the browser voice. "wait" while Kokoro still loads, so the first reply after a page
// load is not read by the other voice.
export function engineFor(choice: EngineChoice, kokoro: KokoroState, language: string | null, anyway = false): "browser" | "kokoro" | "wait" {
  if (choice !== "kokoro" || language !== null) return "browser"
  if (kokoro.phase === "ready" || (kokoro.phase === "slow" && anyway)) return "kokoro"
  if (kokoro.phase === "loading" || kokoro.phase === "idle") return "wait"
  return "browser"
}

// One line for Settings on why the browser voice reads instead of Kokoro, or what Kokoro is doing.
export function kokoroNote(kokoro: KokoroState, anyway = false): string | null {
  if (kokoro.phase === "slow" && anyway) return `Using Kokoro anyway, though it is slower than speech on this computer (${kokoro.rtf.toFixed(2)} seconds of work per second of speech). It may pause between sentences.`
  switch (kokoro.phase) {
    case "no-webgpu":
      return "This browser has no WebGPU, which the Kokoro voice needs. The browser voice reads instead."
    case "not-downloaded":
      return "Download the Kokoro voice to use it. Until then the browser voice reads."
    case "loading":
      return "Loading the Kokoro voice and checking its speed on this computer..."
    case "ready":
      return `Kokoro is ready. It makes speech ${speedWords(kokoro.rtf)}.`
    case "slow":
      return `Kokoro is too slow on this computer (${kokoro.rtf.toFixed(2)} seconds of work per second of speech; it needs ${MAX_KOKORO_RTF} or less). The browser voice reads instead.`
    case "failed":
      return "The Kokoro voice could not load. The browser voice reads instead."
    default:
      return null
  }
}

function speedWords(rtf: number): string {
  const times = 1 / rtf
  return times >= 1.95 ? `${Math.round(times)} times faster than it is spoken` : "a little faster than it is spoken"
}

// The parts of SpeechSynthesisVoice Got6 looks at.
export interface BrowserVoice {
  name: string
  lang: string
  voiceURI: string
  localService: boolean
  default: boolean
}

// An online voice sends the text it reads to its maker. Says to whom, as far as the name tells.
export function onlineVoiceNote(voice: BrowserVoice): string | null {
  if (voice.localService) return null
  if (/google/i.test(voice.name)) return "online: sends the text to Google"
  if (/microsoft/i.test(voice.name)) return "online: sends the text to Microsoft"
  return "online: sends the text over the internet"
}

// Local voices only, unless online voices are allowed. Each voice once.
export function usableVoices(voices: readonly BrowserVoice[], allowOnline: boolean): BrowserVoice[] {
  const seen = new Set<string>()
  return voices.filter((voice) => {
    if ((!voice.localService && !allowOnline) || seen.has(voice.voiceURI)) return false
    seen.add(voice.voiceURI)
    return true
  })
}

const langOf = (tag: string): string => tag.toLowerCase().split(/[-_]/)[0]

// The voice that reads: the owner's pick if usable and in the language, else one in the language (the page's
// English region first), else none. Never an online voice unless allowed.
export function pickBrowserVoice(voices: readonly BrowserVoice[], options: { allowOnline: boolean; preferred: string | null; language: string; region?: string }): BrowserVoice | null {
  const usable = usableVoices(voices, options.allowOnline)
  const wanted = langOf(options.language)
  const inLanguage = usable.filter((voice) => langOf(voice.lang) === wanted)
  const preferred = inLanguage.find((voice) => voice.voiceURI === options.preferred)
  if (preferred !== undefined) return preferred
  const region = options.region?.toLowerCase()
  const score = (voice: BrowserVoice): number => (voice.localService ? 4 : 0) + (region !== undefined && voice.lang.toLowerCase().replace("_", "-") === region ? 2 : 0) + (voice.default ? 1 : 0)
  return [...inLanguage].sort((a, b) => score(b) - score(a))[0] ?? null
}
