import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { spawnAntigravity } from "../src/acp/process.js"

const { values } = parseArgs({
  options: {
    cwd: { type: "string", default: process.cwd() },
    binary: { type: "string", default: "agy" },
    prompt: { type: "string" },
    help: { type: "boolean", default: false },
  },
  strict: true,
})

if (values.help) {
  console.log(`Usage: npm run probe -- [--cwd PATH] [--binary PATH] [--prompt TEXT]

Without --prompt: initialize ACP, create a session, print its metadata, exit.
With --prompt: send text and print text replies. Permission requests are denied.
This is not an OS sandbox: AGY's own existing permissions and settings still apply.
Use a disposable directory. A prompt may consume your plan's credits.
Authentication stays in the official CLI; sign in with agy before running this.`)
} else {
  const abort = new AbortController()
  const stop = () => abort.abort(new Error("Interrupted"))
  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)
  let session: Awaited<ReturnType<typeof spawnAntigravity>> | undefined
  try {
    session = await spawnAntigravity({
      cwd: resolve(values.cwd),
      binary: values.binary,
      signal: abort.signal,
    })
    console.log(
      JSON.stringify({ initialization: session.initialization, session: session.session }, null, 2),
    )
    if (values.prompt !== undefined) {
      const result = await session.prompt(values.prompt, {
        signal: abort.signal,
        onUpdate(update) {
          if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
            process.stdout.write(update.content.text)
          }
        },
      })
      console.log(`\nStop reason: ${result.stopReason}`)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  } finally {
    await session?.close()
    process.removeListener("SIGINT", stop)
    process.removeListener("SIGTERM", stop)
  }
}
