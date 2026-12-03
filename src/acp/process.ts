import { spawn } from "node:child_process"
import { once } from "node:events"
import { isAbsolute } from "node:path"
import { Readable, Writable } from "node:stream"
import { ndJsonStream } from "@agentclientprotocol/sdk"
import { connectSession, type AcpSession, type ConnectOptions } from "./session.js"

export interface AntigravityOptions extends ConnectOptions {
  /** Path to the official CLI, not a shell command. Arguments are always ["acp"]. */
  binary?: string
  /** Optional lifetime stdout byte budget, applied before NDJSON decoding. */
  maxStdoutBytes?: number
}

export interface AntigravitySession extends Omit<AcpSession, "close"> {
  close(): Promise<void>
}

export class AcpOutputLimitError extends Error {}

/** Launch only the unmodified ACP runtime. Never read or copy its OAuth tokens. */
export async function spawnAntigravity(options: AntigravityOptions): Promise<AntigravitySession> {
  if (!isAbsolute(options.cwd)) throw new Error("ACP cwd must be an absolute path")
  options.signal?.throwIfAborted()
  if (
    options.maxStdoutBytes !== undefined &&
    (!Number.isSafeInteger(options.maxStdoutBytes) || options.maxStdoutBytes <= 0)
  ) {
    throw new Error("ACP stdout budget must be a positive safe integer")
  }
  const binary = options.binary ?? "agy"
  const child = spawn(binary, ["acp"], {
    cwd: options.cwd,
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
  })
  // Drain diagnostics so stderr cannot deadlock the child; don't log user data.
  child.stderr.resume()
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()))
  let session: AcpSession | undefined
  let transportFailure: Error | undefined
  let stopping: Promise<void> | undefined
  const stop = () => (stopping ??= stopOnce())
  const stopOnce = async () => {
    session?.close()
    let timer: ReturnType<typeof setTimeout> | undefined
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM")
      timer = setTimeout(() => child.kill("SIGKILL"), 1_000)
    }
    try {
      await exited
    } finally {
      clearTimeout(timer)
    }
  }

  child.on("error", (error) => session?.close(error))
  child.on("exit", (code, signal) => {
    session?.close(new Error(`Antigravity exited (${signal ?? code ?? "unknown"})`))
  })
  try {
    await once(child, "spawn")
    let stdout = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>
    if (options.maxStdoutBytes !== undefined) {
      const budget = options.maxStdoutBytes
      let bytes = 0
      stdout = stdout.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength
            if (bytes > budget) {
              const error = new AcpOutputLimitError("ACP stdout byte budget exceeded")
              transportFailure = error
              session?.close(error)
              child.kill("SIGTERM")
              throw error
            }
            controller.enqueue(chunk)
          },
        }),
      )
    }
    const stream = ndJsonStream(Writable.toWeb(child.stdin), stdout)
    session = await connectSession(stream, options)
    return {
      signal: session.signal,
      initialization: session.initialization,
      session: session.session,
      get configOptions() {
        return session!.configOptions
      },
      setConfigOption: session.setConfigOption,
      prompt: session.prompt,
      close: stop,
    }
  } catch (error) {
    await stop()
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        `Cannot launch ${binary}. Install the official Antigravity CLI and sign in with agy.`,
        { cause: error },
      )
    }
    throw transportFailure ?? error
  }
}
