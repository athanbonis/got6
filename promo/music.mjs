// Writes out/music.wav: an original, simple track made from sine waves only (no samples).
// Soft pad chords, a light plucked arpeggio and a gentle pulse; fades in and out.
// Usage: node music.mjs [seconds]   (default: the cut's length from scenes.mjs)
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { totalLength } from "./scenes.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RATE = 44_100
const BPM = 104
const BEAT = 60 / BPM
const seconds = Number(process.argv[2] ?? totalLength())
const frames = Math.ceil(seconds * RATE)
const left = new Float32Array(frames)
const right = new Float32Array(frames)

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12)
// I - vi - IV - V in D major, two bars each: Dmaj9, Bm7, Gmaj7, A6sus.
const CHORDS = [
  { bass: 38, notes: [62, 66, 69, 73, 76] },
  { bass: 35, notes: [59, 62, 66, 69, 74] },
  { bass: 31, notes: [59, 62, 66, 67, 71] },
  { bass: 33, notes: [57, 61, 64, 66, 71] },
]
const BAR = 4 * BEAT
const chordAt = (t) => CHORDS[Math.floor(t / (2 * BAR)) % CHORDS.length]

function add(start, length, fn, pan = 0) {
  const from = Math.max(0, Math.floor(start * RATE))
  const to = Math.min(frames, Math.floor((start + length) * RATE))
  const l = Math.cos(((pan + 1) * Math.PI) / 4)
  const r = Math.sin(((pan + 1) * Math.PI) / 4)
  for (let i = from; i < to; i++) {
    const v = fn((i - from) / RATE)
    left[i] += v * l
    right[i] += v * r
  }
}

// Pad: each chord as detuned sines with a slow swell, overlapping the next chord a little.
for (let start = 0; start < seconds; start += 2 * BAR) {
  const chord = chordAt(start + 0.01)
  const length = 2 * BAR + 1.2
  chord.notes.forEach((note, n) => {
    for (const detune of [-0.06, 0.06]) {
      const f = hz(note) * 2 ** (detune / 12)
      const phase = n * 1.7 + detune * 10
      add(start, length, (t) => {
        const env = Math.min(1, t / 1.4) * Math.min(1, (length - t) / 1.2)
        return 0.028 * env * (Math.sin(2 * Math.PI * f * t + phase) + 0.18 * Math.sin(4 * Math.PI * f * t + phase))
      }, detune < 0 ? -0.5 : 0.5)
    }
  })
  // Bass: a soft low sine per chord.
  const f = hz(chord.bass + 12)
  add(start, length, (t) => 0.09 * Math.min(1, t / 0.08) * Math.min(1, (length - t) / 1.0) * Math.exp(-t * 0.18) * Math.sin(2 * Math.PI * f * t))
}

// Pluck arpeggio on eighth notes, entering after the first two bars.
const PATTERN = [0, 2, 1, 3, 2, 4, 3, 1]
for (let step = 0, t = 2 * BAR; t < seconds; step++, t += BEAT / 2) {
  const chord = chordAt(t)
  const note = chord.notes[PATTERN[step % PATTERN.length]] + 12
  const f = hz(note)
  const accent = step % 2 === 0 ? 1 : 0.7
  add(t, 1.2, (x) => 0.05 * accent * Math.exp(-x * 5.5) * (Math.sin(2 * Math.PI * f * x) + 0.3 * Math.sin(4 * Math.PI * f * x) * Math.exp(-x * 9)), step % 4 < 2 ? -0.35 : 0.35)
}

// Pulse: a soft kick on beats 1 and 3, and a quiet tick on the off-beats, from bar 5 on.
for (let beat = 0, t = 0; t < seconds; beat++, t += BEAT) {
  if (t < 4 * BAR) continue
  if (beat % 2 === 0) add(t, 0.35, (x) => 0.16 * Math.exp(-x * 14) * Math.sin(2 * Math.PI * (48 + 70 * Math.exp(-x * 30)) * x))
  let seed = beat * 9301 + 49297
  const noise = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280) * 2 - 1
  add(t + BEAT / 2, 0.06, (x) => 0.018 * Math.exp(-x * 70) * noise(), 0.25)
}

// Room: a few feedback delays, mixed in quietly.
for (const [buffer, delays] of [[left, [0.0297, 0.0371, 0.0411]], [right, [0.0313, 0.0353, 0.0437]]]) {
  const dry = Float32Array.from(buffer)
  for (const d of delays) {
    const n = Math.floor(d * RATE)
    const echo = new Float32Array(frames)
    for (let i = n; i < frames; i++) echo[i] = dry[i - n] + 0.72 * echo[i - n]
    for (let i = 0; i < frames; i++) buffer[i] += 0.06 * echo[i]
  }
}

// Fades, then peak level at -3 dBFS.
const fadeIn = 1.5
const fadeOut = 3.0
let peak = 0
for (let i = 0; i < frames; i++) {
  const t = i / RATE
  const g = Math.min(1, t / fadeIn) * Math.min(1, Math.max(0, (seconds - t) / fadeOut))
  left[i] *= g
  right[i] *= g
  peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
}
const gain = peak > 0 ? 0.708 / peak : 1

const data = Buffer.alloc(frames * 4)
for (let i = 0; i < frames; i++) {
  data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i] * gain)) * 32767), i * 4)
  data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i] * gain)) * 32767), i * 4 + 2)
}
const header = Buffer.alloc(44)
header.write("RIFF", 0)
header.writeUInt32LE(36 + data.length, 4)
header.write("WAVEfmt ", 8)
header.writeUInt32LE(16, 16)
header.writeUInt16LE(1, 20)
header.writeUInt16LE(2, 22)
header.writeUInt32LE(RATE, 24)
header.writeUInt32LE(RATE * 4, 28)
header.writeUInt16LE(4, 32)
header.writeUInt16LE(16, 34)
header.write("data", 36)
header.writeUInt32LE(data.length, 40)
mkdirSync(path.join(HERE, "out"), { recursive: true })
writeFileSync(path.join(HERE, "out", "music.wav"), Buffer.concat([header, data]))
console.log(`music: ${seconds.toFixed(1)} s -> out/music.wav`)
