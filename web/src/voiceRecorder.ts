import { recordingProblem, type VoiceProblem } from "./voiceText.js"

// Records from the mic and hands back 16 kHz mono samples. The audio stays in memory in this page.
export interface Recorder {
  stop: () => Promise<Float32Array>
  cancel: () => void
}

export interface RecordOptions {
  // Talk mode: the browser's echo cancellation and noise suppression, so the lead's voice is not heard back.
  echoCancellation?: boolean
  // Talk mode: the mic's loudness (RMS, 0 to 1) about every 50 ms while recording, from an AnalyserNode.
  onLevel?: (rms: number, at: number) => void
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

// Reads the stream's loudness on a timer; returns the function that stops it.
function watchLevel(stream: MediaStream, onLevel: (rms: number, at: number) => void): () => void {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples)
    let sum = 0
    for (const sample of samples) sum += sample * sample
    onLevel(Math.sqrt(sum / samples.length), performance.now())
  }, LEVEL_MS)
  return () => {
    clearInterval(timer)
    void context.close().catch(() => undefined)
  }
}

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
  const stopLevel = options.onLevel === undefined ? () => undefined : watchLevel(stream, options.onLevel)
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
  }
}
