import { downsample, joinChunks } from "./pcm.js"
import { recordingProblem, type VoiceProblem } from "./voiceText.js"

// Records from the mic and hands back 16 kHz mono samples. The audio stays in memory in this page.
export interface Recorder {
  stop: () => Promise<Float32Array>
  cancel: () => void
  // Talk mode, with keepSamples: what was heard so far as 16 kHz mono, for the live transcript. Empty otherwise.
  peek: () => Float32Array
}

export interface RecordOptions {
  // Talk mode: the browser's echo cancellation and noise suppression, so the lead's voice is not heard back.
  echoCancellation?: boolean
  // Talk mode: the mic's loudness (RMS, 0 to 1) about every 50 ms while recording, from an AnalyserNode.
  onLevel?: (rms: number, at: number) => void
  // Talk mode: keep the raw samples too, so peek() can show words while the owner still speaks. Needs onLevel.
  keepSamples?: boolean
}

export class RecordingError extends Error {
  constructor(readonly problem: VoiceProblem) {
    super(problem)
  }
}

function release(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

const LEVEL_MS = 50

interface Watch {
  stop: () => void
  peek: () => Float32Array
}

// Reads the stream's loudness on a timer, and keeps its samples when asked.
function watchLevel(stream: MediaStream, onLevel: (rms: number, at: number) => void, keep: boolean): Watch {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  const source = context.createMediaStreamSource(stream)
  source.connect(analyser)
  const chunks: Float32Array[] = []
  // ScriptProcessorNode needs no module file, so the page policy stays as it is. Its output is silent.
  const keeper = keep ? context.createScriptProcessor(4096, 1, 1) : null
  if (keeper !== null) {
    keeper.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)))
    source.connect(keeper)
    keeper.connect(context.destination)
  }
  const samples = new Float32Array(analyser.fftSize)
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples)
    let sum = 0
    for (const sample of samples) sum += sample * sample
    onLevel(Math.sqrt(sum / samples.length), performance.now())
  }, LEVEL_MS)
  return {
    stop: () => {
      clearInterval(timer)
      if (keeper !== null) keeper.onaudioprocess = null
      void context.close().catch(() => undefined)
    },
    peek: () => downsample(joinChunks(chunks), context.sampleRate),
  }
}

const NO_WATCH: Watch = { stop: () => undefined, peek: () => new Float32Array(0) }

export async function startRecording(options: RecordOptions = {}): Promise<Recorder> {
  if (typeof MediaRecorder === "undefined" || navigator.mediaDevices === undefined) throw new RecordingError("unsupported")
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: options.echoCancellation === true ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : true })
  } catch (error) {
    throw new RecordingError(recordingProblem(error instanceof DOMException ? error.name : ""))
  }
  const recorder = new MediaRecorder(stream)
  const chunks: Blob[] = []
  recorder.addEventListener("dataavailable", (event) => chunks.push(event.data))
  recorder.start()
  const watch = options.onLevel === undefined ? NO_WATCH : watchLevel(stream, options.onLevel, options.keepSamples === true)
  const stopLevel = watch.stop
  return {
    stop: () =>
      new Promise((resolve, reject) => {
        stopLevel()
        recorder.addEventListener("stop", () => {
          release(stream)
          new Blob(chunks)
            .arrayBuffer()
            .then(async (bytes) => {
              const context = new AudioContext({ sampleRate: 16000 })
              try {
                const decoded = await context.decodeAudioData(bytes)
                resolve(decoded.getChannelData(0))
              } finally {
                void context.close()
              }
            })
            .catch(() => reject(new RecordingError("transcribe")))
        })
        if (recorder.state === "inactive") reject(new RecordingError("transcribe"))
        else recorder.stop()
      }),
    cancel: () => {
      stopLevel()
      release(stream)
      if (recorder.state !== "inactive") recorder.stop()
    },
    peek: watch.peek,
  }
}
