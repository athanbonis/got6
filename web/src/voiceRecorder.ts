import { recordingProblem, type VoiceProblem } from "./voiceText.js"

// Records from the mic and hands back 16 kHz mono samples. The audio stays in memory in this page.
export interface Recorder {
  stop: () => Promise<Float32Array>
  cancel: () => void
}

export class RecordingError extends Error {
  constructor(readonly problem: VoiceProblem) {
    super(problem)
  }
}

function release(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

export async function startRecording(): Promise<Recorder> {
  if (typeof MediaRecorder === "undefined" || navigator.mediaDevices === undefined) throw new RecordingError("unsupported")
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch (error) {
    throw new RecordingError(recordingProblem(error instanceof DOMException ? error.name : ""))
  }
  const recorder = new MediaRecorder(stream)
  const chunks: Blob[] = []
  recorder.addEventListener("dataavailable", (event) => chunks.push(event.data))
  recorder.start()
  return {
    stop: () =>
      new Promise((resolve, reject) => {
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
      release(stream)
      if (recorder.state !== "inactive") recorder.stop()
    },
  }
}
