#!/usr/bin/env node
// Disposable local process fixture, NOT AGY. No account, model or network calls.
import { readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"

if (process.argv.length !== 3 || process.argv[2] !== "acp") throw new Error("Expected exactly acp")
writeFileSync("fixture.pid", String(process.pid))
let behavior = ""
try {
  behavior = readFileSync("fixture.behavior", "utf8")
} catch {}
if (behavior === "startup-fail") process.exit(9)
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const respond = (id, result) => send({ jsonrpc: "2.0", id, result })
const config = (model = "process-one") => [
  {
    id: "process-mode",
    category: "mode",
    name: "Mode",
    type: "select",
    currentValue: "fixture-review",
    options: [{ value: "fixture-review", name: "Fixture only" }],
  },
  {
    id: "process-model",
    category: "model",
    name: "Model",
    type: "select",
    currentValue: model,
    options: [
      { value: "process-one", name: "Process One" },
      { value: "process-two", name: "Process Two" },
    ],
  },
]
const text = (value) =>
  send({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "process-task",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } },
    },
  })
let pending
let ignoresCancel = false
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  switch (message.method) {
    case "initialize":
      respond(message.id, {
        protocolVersion: 1,
        agentInfo: { name: "process-task-fixture", version: "1" },
      })
      break
    case "session/new":
      respond(message.id, { sessionId: "process-task", configOptions: config() })
      break
    case "session/set_config_option":
      respond(message.id, { configOptions: config(message.params.value) })
      break
    case "session/prompt": {
      const prompt = message.params.prompt[0].text
      text("Started")
      if (prompt.includes("TASK_FIXTURE_FLOOD")) {
        process.stdout.write("x".repeat(2 * 1024 * 1024 + 1))
        break
      }
      if (prompt.includes("TASK_FIXTURE_CRASH")) process.exit(7)
      if (prompt.includes("TASK_FIXTURE_WAIT") || prompt.includes("TASK_FIXTURE_IGNORE_CANCEL")) {
        pending = message.id
        ignoresCancel = prompt.includes("TASK_FIXTURE_IGNORE_CANCEL")
        if (ignoresCancel) process.on("SIGTERM", () => {})
        break
      }
      text("Fake process final report.")
      respond(message.id, { stopReason: "end_turn" })
      break
    }
    case "session/cancel":
      if (pending !== undefined && !ignoresCancel) {
        respond(pending, { stopReason: "cancelled" })
        pending = undefined
      }
      break
  }
}
