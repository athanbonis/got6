// Talk mode: when has the owner finished speaking? Pure, fed the mic's loudness (RMS of an AnalyserNode's samples,
// 0 to 1) about every 50 ms. No model: speech is louder than the room. It first needs some speech (a cough or a click
// is too short), then a pause; a very long turn ends by itself.

export interface PauseOptions {
  // Loudness that always counts as quiet.
  floor: number
  // Speech is this many times louder than the room's own noise.
  ratio: number
  // Speech needed before a pause counts.
  minSpeechMs: number
  // Quiet after speech that ends the turn.
  silenceMs: number
  // A turn this long ends by itself.
  maxMs: number
}

export const PAUSE_OPTIONS: PauseOptions = { floor: 0.012, ratio: 3, minSpeechMs: 300, silenceMs: 900, maxMs: 30_000 }

export interface PauseState {
  // The room's noise level, followed while it is quiet.
  noise: number
  speechMs: number
  quietMs: number
  heard: boolean
  // Time since speech was first heard.
  sinceSpeechMs: number
  lastAt: number | null
}

const NOISE_START_CAP = 0.03

export const PAUSE_START: PauseState = { noise: 0, speechMs: 0, quietMs: 0, heard: false, sinceSpeechMs: 0, lastAt: null }

// One reading; paused is true once, when the turn ends.
export function pauseStep(state: PauseState, rms: number, at: number, options: PauseOptions = PAUSE_OPTIONS): { state: PauseState; paused: boolean } {
  // A gap (a slow timer, a background tab) counts as at most 200 ms.
  const dt = state.lastAt === null ? 0 : Math.min(200, Math.max(0, at - state.lastAt))
  const level = Number.isFinite(rms) ? Math.max(0, rms) : 0
  // The first reading is the room (capped, in case speech starts at once); after that the noise level follows quiet
  // readings, faster down than up.
  const before = state.lastAt === null ? Math.min(level, NOISE_START_CAP) : state.noise
  const loud = level > Math.max(options.floor, before * options.ratio)
  const noise = loud ? before : level < before ? before * 0.7 + level * 0.3 : before * 0.95 + level * 0.05
  if (!state.heard) {
    // Speech must be mostly continuous to count: quiet takes it back down.
    const speechMs = loud ? state.speechMs + dt : Math.max(0, state.speechMs - dt)
    const heard = speechMs >= options.minSpeechMs
    return { state: { ...state, noise, speechMs, heard, sinceSpeechMs: heard ? speechMs : 0, lastAt: at }, paused: false }
  }
  const quietMs = loud ? 0 : state.quietMs + dt
  const sinceSpeechMs = state.sinceSpeechMs + dt
  const paused = quietMs >= options.silenceMs || sinceSpeechMs >= options.maxMs
  return { state: { ...state, noise, quietMs, sinceSpeechMs, lastAt: at }, paused }
}
