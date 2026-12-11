// For a parent that owns this server: when it closes our input or dies, we stop.
export function exitWhenClosed(input: NodeJS.ReadableStream, exit: () => void): void {
  let done = false
  const once = (): void => {
    if (done) return
    done = true
    exit()
  }
  input.on("end", once)
  input.on("close", once)
  input.on("error", once)
  input.resume()
}
