// Joins out/clips/*.mp4 into out/got6-promo.mp4: trims, crossfades, captions and music.
// Also writes out/poster.png (end card) and out/teaser.gif (5 s, for chat).
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ffmpegPath from "ffmpeg-static"
import { FADE, FPS, HEIGHT, WIDTH, resolveScenes, sceneStarts, totalLength } from "./scenes.mjs"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(HERE, "out")
const VIDEO = path.join(OUT, "got6-promo.mp4")
// Music under the picture, kept modest.
const MUSIC_GAIN = 0.5
const CAPTION_FADE = 0.35
const CAPTION_SLIDE = 22

function ffmpeg(args) {
  const result = spawnSync(ffmpegPath, ["-y", "-hide_banner", "-loglevel", "error", ...args], { cwd: OUT, stdio: "inherit" })
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${args.join(" ").slice(0, 200)}`)
}

// Scenes with the marks record.mjs noted (reply times) turned into seconds.
const SCENES = resolveScenes()
const total = totalLength(SCENES)
const starts = sceneStarts(SCENES)
const inputs = []
const filters = []

for (const scene of SCENES) {
  const clip = path.join(OUT, "clips", `${scene.id}.mp4`)
  if (!existsSync(clip)) throw new Error(`missing ${clip}: run node record.mjs first`)
  inputs.push("-i", clip)
}
SCENES.forEach((scene, i) => {
  // Hold the last frame if a clip runs short, then cut the part the cut uses.
  filters.push(`[${i}:v]tpad=stop_mode=clone:stop_duration=3,trim=start=${scene.start}:duration=${scene.length},setpts=PTS-STARTPTS,fps=${FPS},scale=${WIDTH}:${HEIGHT},format=yuv420p,settb=AVTB[s${i}]`)
})
let last = "s0"
for (let i = 1; i < SCENES.length; i++) {
  const next = `x${i}`
  filters.push(`[${last}][s${i}]xfade=transition=fade:duration=${FADE}:offset=${starts[i].toFixed(3)}[${next}]`)
  last = next
}

// Captions: full-frame transparent PNGs from record.mjs, faded and slid in at their times.
let input = SCENES.length
SCENES.forEach((scene, i) => {
  scene.captions.forEach(([, from, to], index) => {
    const png = path.join(OUT, "captions", `${scene.id}-${index}.png`)
    if (!existsSync(png)) throw new Error(`missing ${png}: run node record.mjs first`)
    inputs.push("-loop", "1", "-framerate", String(FPS), "-t", total.toFixed(3), "-i", png)
    const a = (starts[i] + from).toFixed(3)
    const b = (starts[i] + to).toFixed(3)
    const out = (starts[i] + to - CAPTION_FADE).toFixed(3)
    filters.push(`[${input}:v]format=rgba,fade=t=in:st=${a}:d=${CAPTION_FADE}:alpha=1,fade=t=out:st=${out}:d=${CAPTION_FADE}:alpha=1[c${input}]`)
    const y = `${CAPTION_SLIDE}*pow(max(0\\,1-(t-${a})/0.45)\\,3)`
    filters.push(`[${last}][c${input}]overlay=x=0:y='${y}':enable='between(t\\,${a}\\,${b})'[o${input}]`)
    last = `o${input}`
    input += 1
  })
})
filters.push(`[${last}]format=yuv420p[v]`)

const music = path.join(OUT, "music.wav")
if (!existsSync(music)) throw new Error("missing out/music.wav: run node music.mjs first")
inputs.push("-i", music)
filters.push(`[${input}:a]atrim=0:${total.toFixed(3)},volume=${MUSIC_GAIN}[a]`)

ffmpeg([...inputs, "-filter_complex", filters.join(";"), "-map", "[v]", "-map", "[a]", "-t", total.toFixed(3), "-r", String(FPS), "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", VIDEO])
console.log(`video: ${total.toFixed(1)} s -> ${path.relative(HERE, VIDEO)}`)

// Poster: the end card once the tagline is in.
ffmpeg(["-ss", (total - 1.2).toFixed(2), "-i", VIDEO, "-frames:v", "1", "poster.png"])
// Teaser: the job scene (an @mention and its reply), 5 s at 960 px.
const job = SCENES.findIndex((scene) => scene.id === "job")
const from = (starts[job] + 2.2).toFixed(2)
ffmpeg(["-ss", from, "-t", "5", "-i", VIDEO, "-filter_complex", "fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", "teaser.gif"])
console.log("poster: out/poster.png, teaser: out/teaser.gif")
