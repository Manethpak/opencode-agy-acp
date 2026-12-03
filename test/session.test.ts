import assert from "node:assert/strict"
import { resolve } from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import * as acp from "@agentclientprotocol/sdk"
import { connectSession, type ConnectOptions } from "../src/acp/session.js"
import { fakeAgent, type FakeAgentOptions } from "./helpers/fake-agent.js"

const cwd = resolve(".")

async function setup(
  t: test.TestContext,
  fakeOptions: FakeAgentOptions = {},
  clientOptions: Partial<ConnectOptions> = {},
) {
  const fake = fakeAgent(fakeOptions)
  t.after(() => fake.connection.close())
  const session = await connectSession(fake.stream, { cwd, ...clientOptions })
  t.after(() => session.close())
  return { ...fake, session }
}

test("initializes without advertising unsupported host capabilities", async (t) => {
  let initialization: acp.InitializeRequest | undefined
  let creation: acp.NewSessionRequest | undefined
  const { session } = await setup(t, {
    async initialize(params) {
      initialization = params
      return { protocolVersion: acp.PROTOCOL_VERSION }
    },
    onNew: (params) => {
      creation = params
    },
  })
  assert.equal(session.session.sessionId, "fake-session")
  assert.deepEqual(initialization?.clientCapabilities, {
    fs: { readTextFile: false, writeTextFile: false },
    terminal: false,
    auth: { terminal: false },
  })
  assert.deepEqual(creation, { cwd, mcpServers: [] })
})

test("streams ordered updates, ignores foreign sessions, and reuses the conversation", async (t) => {
  const prompts: acp.PromptRequest[] = []
  const { session } = await setup(t, {
    async prompt(params, client) {
      prompts.push(params)
      for (const [sessionId, text] of [
        ["another-session", "ignore"],
        [params.sessionId, "hello"],
        [params.sessionId, " world"],
      ] as const) {
        await client.notify(acp.methods.client.session.update, {
          sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
        })
      }
      return { stopReason: "end_turn" }
    },
  })
  const text: string[] = []
  const result = await session.prompt("first", {
    onUpdate(update) {
      if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
        text.push(update.content.text)
      }
    },
  })
  await session.prompt("second")
  assert.equal(result.stopReason, "end_turn")
  assert.deepEqual(text, ["hello", " world"])
  assert.deepEqual(
    prompts.map((prompt) => prompt.sessionId),
    ["fake-session", "fake-session"],
  )
  assert.deepEqual(prompts[0]?.prompt, [{ type: "text", text: "first" }])
})

const permissionRequest: acp.RequestPermissionRequest = {
  sessionId: "fake-session",
  toolCall: { toolCallId: "edit-1", title: "Edit a file", kind: "edit" },
  options: [{ optionId: "allow-one", name: "Allow once", kind: "allow_once" }],
}

test("denies permissions by default", async (t) => {
  let decision: acp.RequestPermissionResponse | undefined
  const { session } = await setup(t, {
    async prompt(_params, client) {
      decision = await client.request(
        acp.methods.client.session.requestPermission,
        permissionRequest,
      )
      return { stopReason: "end_turn" }
    },
  })
  await session.prompt("ask")
  assert.deepEqual(decision, { outcome: { outcome: "cancelled" } })
})

test("accepts only a permission option actually offered by the agent", async (t) => {
  const decisions: acp.RequestPermissionResponse[] = []
  let calls = 0
  const { session } = await setup(
    t,
    {
      async prompt(_params, client) {
        decisions.push(
          await client.request(acp.methods.client.session.requestPermission, permissionRequest),
        )
        return { stopReason: "end_turn" }
      },
    },
    {
      async requestPermission() {
        calls++
        return {
          outcome: { outcome: "selected", optionId: calls === 1 ? "allow-one" : "invented" },
        }
      },
    },
  )
  await session.prompt("valid")
  await session.prompt("invalid")
  assert.deepEqual(decisions, [
    { outcome: { outcome: "selected", optionId: "allow-one" } },
    { outcome: { outcome: "cancelled" } },
  ])
})

test("a failed host permission check remains a denial", async (t) => {
  let decision: acp.RequestPermissionResponse | undefined
  const { session } = await setup(
    t,
    {
      async prompt(_params, client) {
        decision = await client.request(
          acp.methods.client.session.requestPermission,
          permissionRequest,
        )
        return { stopReason: "end_turn" }
      },
    },
    {
      async requestPermission() {
        throw new Error("Host denied")
      },
    },
  )
  await session.prompt("ask")
  assert.equal(decision?.outcome.outcome, "cancelled")
})

test("sends session/cancel and rejects with the caller's abort reason", async (t) => {
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<acp.PromptResponse>()
  let cancelledSession: string | undefined
  const { session } = await setup(t, {
    async prompt() {
      started.resolve()
      return response.promise
    },
    cancel(params) {
      cancelledSession = params.sessionId
      response.resolve({ stopReason: "cancelled" })
    },
  })
  const controller = new AbortController()
  const prompt = session.prompt("wait", { signal: controller.signal })
  const failure = assert.rejects(prompt, /User stopped/)
  await started.promise
  controller.abort(new Error("User stopped"))
  await failure
  assert.equal(cancelledSession, "fake-session")
})

test("closes a non-cooperating connection after the cancellation deadline", async (t) => {
  const started = Promise.withResolvers<void>()
  const { session } = await setup(
    t,
    {
      async prompt() {
        started.resolve()
        return new Promise(() => {})
      },
    },
    { cancellationTimeoutMs: 20 },
  )
  const controller = new AbortController()
  const prompt = session.prompt("ignore cancel", { signal: controller.signal })
  const failure = assert.rejects(prompt, /Stop now/)
  await started.promise
  controller.abort(new Error("Stop now"))
  await failure
  await assert.rejects(session.prompt("cannot reuse a broken connection"))
})

test("rejects concurrent turns rather than mixing their updates", async (t) => {
  const response = Promise.withResolvers<acp.PromptResponse>()
  const { session } = await setup(t, { prompt: () => response.promise })
  const first = session.prompt("first")
  await assert.rejects(session.prompt("second"), /already running/)
  response.resolve({ stopReason: "end_turn" })
  await first
})

test("rejects aborted and empty prompts before sending a turn", async (t) => {
  let prompts = 0
  const { session } = await setup(t, {
    async prompt() {
      prompts++
      return { stopReason: "end_turn" }
    },
  })
  await assert.rejects(session.prompt(" "), /must not be empty/)
  await assert.rejects(
    session.prompt("cancelled", { signal: AbortSignal.abort(new Error("Already stopped")) }),
    /Already stopped/,
  )
  assert.equal(prompts, 0)
})

test("rejects an incompatible protocol", async (t) => {
  const fake = fakeAgent({ protocolVersion: acp.PROTOCOL_VERSION + 100 })
  t.after(() => fake.connection.close())
  await assert.rejects(connectSession(fake.stream, { cwd }), /Unsupported ACP protocol/)
})

test("bounds initialization with a deadline", async (t) => {
  const fake = fakeAgent({
    async initialize() {
      await delay(60)
      return { protocolVersion: acp.PROTOCOL_VERSION }
    },
  })
  t.after(() => fake.connection.close())
  await assert.rejects(connectSession(fake.stream, { cwd, handshakeTimeoutMs: 10 }), {
    name: "TimeoutError",
  })
})

test("rejects relative working directories and invalid timeouts", async (t) => {
  const fake = fakeAgent()
  t.after(() => fake.connection.close())
  await assert.rejects(connectSession(fake.stream, { cwd: "relative" }), /absolute path/)
  await assert.rejects(
    connectSession(fake.stream, { cwd, handshakeTimeoutMs: 0 }),
    /positive 32-bit integer/,
  )
})

test("propagates disconnects without silently replacing the conversation", async (t) => {
  const started = Promise.withResolvers<void>()
  const { disconnect, session } = await setup(t, {
    async prompt() {
      started.resolve()
      return new Promise(() => {})
    },
  })
  const prompt = session.prompt("pending")
  const failure = assert.rejects(prompt)
  await started.promise
  disconnect()
  await failure
  await assert.rejects(session.prompt("new turn"))
})
