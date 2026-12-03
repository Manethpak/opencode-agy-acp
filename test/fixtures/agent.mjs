#!/usr/bin/env node
// Fake ACP subprocess: no SDK, credentials, network, or filesystem tools.
import { createInterface } from "node:readline"

if (process.argv.length !== 3 || process.argv[2] !== "acp") {
  throw new Error("Expected exactly one argument: acp")
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const respond = (id, result) => send({ jsonrpc: "2.0", id, result })
let pendingPrompt

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  switch (message.method) {
    case "initialize":
      respond(message.id, { protocolVersion: message.params.protocolVersion })
      break
    case "session/new":
      respond(message.id, {
        sessionId: "subprocess-session",
        _meta: { pid: process.pid, args: process.argv.slice(2) },
      })
      break
    case "session/prompt":
      if (message.params.prompt[0].text === "wait") {
        pendingPrompt = message.id
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: "subprocess-session",
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "waiting" },
            },
          },
        })
        break
      }
      // Larger than a pipe buffer: the client must drain stderr.
      process.stderr.write("diagnostic\n".repeat(10_000))
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "subprocess-session",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "hello from the fake process" },
          },
        },
      })
      respond(message.id, { stopReason: "end_turn" })
      break
    case "session/cancel":
      if (pendingPrompt !== undefined) {
        respond(pendingPrompt, { stopReason: "cancelled" })
        pendingPrompt = undefined
      }
      break
  }
}
