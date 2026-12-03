import assert from "node:assert/strict"
import { resolve } from "node:path"
import test from "node:test"
import * as acp from "@agentclientprotocol/sdk"
import type {
  LanguageModelV3CallOptions,
  LanguageModelV3Message,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider"
import { Agent, Model } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { connectSession, type ConnectOptions } from "../src/acp/session.js"
import { assertInitialMode, requireModeContract, type AcpModeContract } from "../src/acp/modes.js"
import scaffold from "../src/index.js"
import type { AcpAdapter, OpenSession, OwnedSession } from "../src/provider/adapter.js"
import { discoverModels } from "../src/provider/catalog.js"
import { PERMISSION_ACTION, permissionBridge } from "../src/provider/permissions.js"
import { PROVIDER_ID } from "../src/provider/register.js"
import { registerAcpProvider } from "../src/provider/runtime.js"
import { fakeAgent, type FakeAgentOptions } from "./helpers/fake-agent.js"
import { mockHost } from "./helpers/mock-host.js"

const fixtureModeContract: AcpModeContract = {
  agent: { name: "local-mode-fixture-agent", version: "fixture-mode-contract-v1" },
  expectedModeID: "fixture-fixed-mode",
  verification:
    "Local fake-agent fixture only: fixed mode, never changes modes, not evidence about AGY.",
}

function config(currentValue = "real-fixture-model"): acp.SessionConfigOption[] {
  return [
    {
      id: "fixture-model-selector",
      name: "Account models",
      category: "model",
      type: "select",
      currentValue,
      options: [
        { value: "real-fixture-model", name: "Model returned by the fake ACP agent" },
        { value: "second-fixture-model", name: "Second fake account model" },
      ],
    },
  ]
}

function localSessions(options: FakeAgentOptions = {}, discoveryOptions: FakeAgentOptions = {}) {
  const opened: ConnectOptions[] = []
  let closed = 0
  const open: OpenSession = async (input) => {
    opened.push(input)
    let current = "real-fixture-model"
    const fake = fakeAgent({
      initialize: async () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        agentInfo: { ...fixtureModeContract.agent },
        agentCapabilities: { sessionCapabilities: { systemPrompt: {} } },
      }),
      newSession: () => ({
        sessionId: `fixture-${opened.length}`,
        configOptions: config(current),
        modes: {
          currentModeId: fixtureModeContract.expectedModeID,
          availableModes: [{ id: fixtureModeContract.expectedModeID, name: "Fixture only" }],
        },
      }),
      configure: (params) => {
        assert.equal(params.configId, "fixture-model-selector")
        assert.equal(typeof params.value, "string")
        current = params.value as string
        return { configOptions: config(current) }
      },
      // Prompt-mode tests keep discovery valid; discovery regressions supply
      // separate options and must fail before any registration.
      ...(opened.length === 1 ? discoveryOptions : options),
    })
    let session
    try {
      session = await connectSession(fake.stream, input)
    } catch (error) {
      fake.connection.close()
      closed++
      throw error
    }
    let disposed = false
    return {
      ...session,
      get configOptions() {
        return session.configOptions
      },
      async close() {
        if (disposed) return
        disposed = true
        closed++
        session.close()
        fake.connection.close()
      },
    }
  }
  return {
    open,
    opened,
    get closed() {
      return closed
    },
  }
}

async function withRuntime(
  callback: (
    host: ReturnType<typeof mockHost>,
    local: ReturnType<typeof localSessions>,
    adapter: AcpAdapter,
  ) => Promise<void>,
  options: FakeAgentOptions = {},
) {
  const host = mockHost()
  const local = localSessions(options)
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const adapter = yield* registerAcpProvider(host.ctx, {
          open: local.open,
          modeContract: fixtureModeContract,
        })
        yield* Effect.promise(() => callback(host, local, adapter))
      }),
    ),
  )
  assert.equal(local.closed, local.opened.length, "All fake ACP connections must be disposed")
}

async function collect(stream: ReadableStream<LanguageModelV3StreamPart>) {
  const parts: LanguageModelV3StreamPart[] = []
  for await (const part of stream) parts.push(part)
  return parts
}

const prompt: LanguageModelV3Message[] = [
  { role: "system", content: "Keep the official agent loop and tools." },
  { role: "user", content: [{ type: "text", text: "Hello" }] },
]

test("discovers only stable ACP model option values, including groups and explicit selector IDs", () => {
  assert.deepEqual(
    discoverModels(config()).models.map((model) => model.id),
    ["real-fixture-model", "second-fixture-model"],
  )
  const grouped: acp.SessionConfigOption[] = [
    {
      ...config()[0]!,
      category: null,
      type: "select",
      currentValue: "from-agent",
      options: [
        { group: "g", name: "Group", options: [{ value: "from-agent", name: "Agent Model" }] },
      ],
    },
  ]
  assert.equal(discoverModels(grouped, "fixture-model-selector").models[0]?.id, "from-agent")
  assert.throws(() => discoverModels([]), /unambiguous/)
  assert.throws(() => discoverModels([config()[0]!, config()[0]!]), /unambiguous/)
  assert.throws(() => discoverModels(config("unknown")), /valid current/)
  assert.throws(() => discoverModels(grouped), /unambiguous/)
})

test("the default entrypoint remains log-only and does not access provider/runtime services", async () => {
  assert.equal(scaffold.id, "antigravity-acp")
  const ctx = new Proxy(
    { app: { version: "mock-host" } },
    {
      get(target, property) {
        assert.equal(property, "app", "The inert entrypoint must not access runtime domains")
        return target.app
      },
    },
  )
  await Effect.runPromise(scaffold.effect(ctx as never))
})

test("registers a real adapter and clears host tools/vetoes turn retries", async () => {
  await withRuntime(async (host, local) => {
    assert.equal(local.opened.length, 1, "Only metadata discovery has run")
    assert.equal(local.closed, 1)
    assert.equal(host.inventories[0]?.info.package, "aisdk:opencode-antigravity-acp/runtime")
    assert.deepEqual(host.inventories[0]?.models[0]?.variants, [])
    const model = await host.model()
    assert.equal(model.specificationVersion, "v3")
    await assert.rejects(Promise.resolve(model.doGenerate({ prompt })), /unsupported/)
    const context = {
      sessionID: "a",
      agent: "build",
      model: { providerID: PROVIDER_ID, id: "m" },
      system: [],
      messages: [],
      options: {},
      tools: { write: { description: "write", input: {} } },
    }
    await host.hook("context", context as never)
    assert.deepEqual(context.tools, {})
    const retry = { decision: { retry: true, delay: 0 } }
    await host.hook("retry", retry as never)
    assert.deepEqual(retry.decision, { retry: false })
  })
})

test("streams ordered reasoning/text and provider-executed tool results without a host executor", async () => {
  await withRuntime(
    async (host, local) => {
      const model = await host.model()
      const result = await model.doStream({ prompt, headers: await host.request() })
      const parts = await collect(result.stream)
      assert.deepEqual(
        parts
          .filter((part) => part.type.endsWith("-delta"))
          .map((part) => ("delta" in part ? part.delta : "")),
        ["Thinking", "Hello", " world", '{"path":"file.ts"}'],
      )
      const call = parts.find((part) => part.type === "tool-call")
      assert.equal(call?.type === "tool-call" && call.providerExecuted, true)
      const output = parts.find((part) => part.type === "tool-result")
      assert.equal(output?.type === "tool-result" && output.isError, true)
      const finish = parts.at(-1)
      assert.equal(finish?.type === "finish" && finish.finishReason.raw, "end_turn")
      assert.equal(finish?.type === "finish" && finish.usage.inputTokens.total, undefined)
      assert.equal(local.opened[1]?.cwd, resolve("."))
      assert.equal(local.opened[1]?.systemPrompt, prompt[0]?.content)
    },
    {
      async prompt(params, client) {
        const updates: acp.SessionUpdate[] = [
          { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking" } },
          { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } },
          { sessionUpdate: "agent_message_chunk", content: { type: "text", text: " world" } },
          {
            sessionUpdate: "tool_call",
            toolCallId: "tool-1",
            name: "write",
            title: "AGY's write",
            status: "pending",
            rawInput: { path: "old" },
          },
          {
            sessionUpdate: "tool_call_update",
            toolCallId: "tool-1",
            status: "failed",
            rawInput: { path: "file.ts" },
            rawOutput: "AGY failed; not a host write",
          },
        ]
        for (const update of updates) {
          await client.notify(acp.methods.client.session.update, {
            sessionId: params.sessionId,
            update,
          })
        }
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("reuses only an exact verified transcript and refuses existing history/divergence/moves", async () => {
  const prompts: acp.PromptRequest[] = []
  await withRuntime(
    async (host, local) => {
      const model = await host.model()
      const headers = await host.request()
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt: [
              ...prompt,
              { role: "assistant", content: [{ type: "text", text: "Old history" }] },
              { role: "user", content: [{ type: "text", text: "Continue" }] },
            ],
            headers,
          }),
        ),
        /existing OpenCode history/,
      )
      await collect((await model.doStream({ prompt, headers: await host.request() })).stream)
      const second: LanguageModelV3Message[] = [
        ...prompt,
        { role: "assistant", content: [{ type: "text", text: "reply" }] },
        { role: "user", content: [{ type: "text", text: "Second" }] },
      ]
      await collect(
        (await model.doStream({ prompt: second, headers: await host.request() })).stream,
      )
      assert.equal(local.opened.length, 2, "One discovery + one reused conversation")
      assert.deepEqual(
        prompts.map((value) => value.prompt),
        [[{ type: "text", text: "Hello" }], [{ type: "text", text: "Second" }]],
      )
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt,
            headers: await host.request(),
          }),
        ),
        /divergence/,
      )
      host.state.directory = resolve("somewhere-else")
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt: second,
            headers: await host.request(),
          }),
        ),
        /move/,
      )
    },
    {
      async prompt(params, client) {
        prompts.push(params)
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "reply" },
          },
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("isolates interleaved OpenCode sessions and does not fall back to the latest session", async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const seen: string[] = []
  await withRuntime(
    async (host) => {
      const model = await host.model()
      const a = collect((await model.doStream({ prompt, headers: await host.request() })).stream)
      await started.promise
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt,
            headers: await host.request(),
          }),
        ),
        /active turn/,
      )
      const b = collect(
        (
          await model.doStream({
            prompt,
            headers: await host.request({ sessionID: "session-b" as never }),
          })
        ).stream,
      )
      release.resolve()
      await Promise.all([a, b])
      assert.equal(new Set(seen).size, 2)
      await assert.rejects(Promise.resolve(model.doStream({ prompt })), /route/)
      const consumed = await host.request({ sessionID: "session-c" as never })
      await collect((await model.doStream({ prompt, headers: consumed })).stream)
      await assert.rejects(
        Promise.resolve(model.doStream({ prompt, headers: consumed })),
        /consumed/,
      )
    },
    {
      async prompt(params) {
        seen.push(params.sessionId)
        started.resolve()
        await release.promise
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("explicitly rejects auxiliary requests, Plan/custom agents, variants, forks and restrictions", async () => {
  await withRuntime(async (host, local) => {
    const model = await host.model()
    for (const kind of ["title", "generate", "compaction"] as const) {
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt,
            headers: await host.request({ kind }),
          }),
        ),
        /auxiliary/,
      )
    }
    for (const agent of ["plan", "custom"]) {
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt,
            headers: await host.request({ agent: Agent.ID.make(agent) }),
          }),
        ),
        /Plan\/custom/,
      )
    }
    await assert.rejects(
      Promise.resolve(
        model.doStream({
          prompt,
          headers: await host.request({
            model: {
              providerID: PROVIDER_ID,
              id: Model.ID.make("real-fixture-model"),
              variant: Model.VariantID.make("invented-effort"),
            },
          }),
        }),
      ),
      /variant/,
    )
    host.state.fork = { sessionID: "another" }
    await assert.rejects(
      Promise.resolve(
        model.doStream({
          prompt,
          headers: await host.request(),
        }),
      ),
      /fork/,
    )
    host.state.fork = undefined
    host.state.agent = { ...host.state.agent, system: "Custom agent restriction" }
    await assert.rejects(
      Promise.resolve(
        model.doStream({
          prompt,
          headers: await host.request(),
        }),
      ),
      /customized/,
    )
    assert.equal(local.opened.length, 1, "Unsupported requests must not open a conversation")
  })
})

test("rejects raw-model settings and host tools before any ACP prompt", async () => {
  await withRuntime(async (host, local) => {
    const model = await host.model()
    const unsupported: Partial<LanguageModelV3CallOptions>[] = [
      { temperature: 0 },
      { maxOutputTokens: 3 },
      { responseFormat: { type: "json" } },
      { tools: [{ type: "function", name: "write", inputSchema: {} }] },
      { providerOptions: { antigravity: { effort: "guessed" } } },
    ]
    for (const options of unsupported) {
      await assert.rejects(
        Promise.resolve(model.doStream({ prompt, ...options })),
        /unsupported|settings/,
      )
    }
    assert.equal(local.opened.length, 1)
  })
})

test("selects an actual live model and checks the agent acknowledged it", async () => {
  await withRuntime(async (host) => {
    const model = await host.model("second-fixture-model")
    await collect(
      (
        await model.doStream({
          prompt,
          headers: await host.request({
            model: { providerID: PROVIDER_ID, id: Model.ID.make("second-fixture-model") },
          }),
        })
      ).stream,
    )
  })
  await withRuntime(
    async (host) => {
      const model = await host.model("second-fixture-model")
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request({
                model: { providerID: PROVIDER_ID, id: Model.ID.make("second-fixture-model") },
              }),
            })
          ).stream,
        ),
        /did not select/,
      )
    },
    { configure: () => ({ configOptions: config() }) },
  )
})

test("bridges once-only approvals and rejections, preserving host deny and never approving always", async () => {
  const decisions: acp.RequestPermissionResponse[] = []
  await withRuntime(
    async (host) => {
      const model = await host.model()
      for (const [index, decision] of ["allow", "reject", "deny"].entries()) {
        host.state.decision = decision as typeof host.state.decision
        await collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request({ sessionID: `permission-${index}` as never }),
            })
          ).stream,
        )
      }
      assert.deepEqual(
        host.state.evaluations.map((event) => event.effect),
        ["ask", "ask", "deny"],
      )
      assert.equal(host.state.evaluations[0]?.action, PERMISSION_ACTION)
      assert.deepEqual((host.state.assertions[0] as { save: string[] }).save, [])
      assert.deepEqual(
        decisions.map((decision) => decision.outcome),
        [
          { outcome: "selected", optionId: "once" },
          { outcome: "selected", optionId: "no" },
          { outcome: "selected", optionId: "no" },
        ],
      )
    },
    {
      async prompt(params, client) {
        decisions.push(
          await client.request(acp.methods.client.session.requestPermission, {
            sessionId: params.sessionId,
            toolCall: { toolCallId: "p1", title: "Run command", kind: "execute" },
            options: [
              { optionId: "once", kind: "allow_once", name: "Allow once" },
              { optionId: "always", kind: "allow_always", name: "Always allow" },
              { optionId: "no", kind: "reject_once", name: "Deny" },
            ],
          }),
        )
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("malformed/always-only permissions and failed/aborted host checks default to denial", async () => {
  const host = mockHost()
  const bridge = permissionBridge(
    host.ctx,
    {
      sessionID: "s" as never,
      agent: Agent.ID.make("build"),
    },
    resolve("."),
  )
  const base: acp.RequestPermissionRequest = {
    sessionId: "acp",
    toolCall: { toolCallId: "p", title: "Ask" },
    options: [{ optionId: "always", kind: "allow_always", name: "Always" }],
  }
  assert.equal((await bridge(base, new AbortController().signal)).outcome.outcome, "cancelled")
  assert.equal(host.state.assertions.length, 0)
  base.options = [{ optionId: "once", kind: "allow_once", name: "Once" }]
  host.state.decision = "reject"
  assert.equal((await bridge(base, new AbortController().signal)).outcome.outcome, "cancelled")
  host.state.decision = "wait"
  const abort = new AbortController()
  const pending = bridge(base, abort.signal)
  abort.abort(new Error("User stopped"))
  assert.equal((await pending).outcome.outcome, "cancelled")
})

test("cancels via the model abort signal and stream-reader cancellation without replaying", async () => {
  let cancellationCount = 0
  const responses: ReturnType<typeof Promise.withResolvers<acp.PromptResponse>>[] = []
  const start = Promise.withResolvers<void>()
  await withRuntime(
    async (host, local) => {
      const model = await host.model()
      const abort = new AbortController()
      const a = collect(
        (
          await model.doStream({
            prompt,
            headers: await host.request(),
            abortSignal: abort.signal,
          })
        ).stream,
      )
      const failure = assert.rejects(a, /Stop turn/)
      await start.promise
      abort.abort(new Error("Stop turn"))
      await failure
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt,
            headers: await host.request(),
          }),
        ),
        /failed\/interrupted/,
      )
      const b = await model.doStream({
        prompt,
        headers: await host.request({ sessionID: "b" as never }),
      })
      const reader = b.stream.getReader()
      while ((await reader.read()).value?.type !== "text-delta") {
        /* Wait for the ACP turn. */
      }
      await reader.cancel(new Error("Reader stopped"))
      assert.equal(cancellationCount, 2)
      assert.equal(local.closed, local.opened.length)
    },
    {
      async prompt(_params, client) {
        const response = Promise.withResolvers<acp.PromptResponse>()
        responses.push(response)
        await client.notify(acp.methods.client.session.update, {
          sessionId: _params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "started" },
          },
        })
        start.resolve()
        return response.promise
      },
      cancel() {
        cancellationCount++
        responses.at(-1)!.resolve({ stopReason: "cancelled" })
      },
    },
  )
})

test("fails closed if system-instruction append support is missing", async () => {
  await withRuntime(
    async (host) => {
      const model = await host.model()
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        ),
        /systemPrompt append/,
      )
    },
    { initialize: async () => ({ protocolVersion: acp.PROTOCOL_VERSION }) },
  )
})

test("unfinished/unknown tool events fail the turn and poison the route instead of inventing results", async () => {
  await withRuntime(
    async (host) => {
      const model = await host.model()
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        ),
        /unfinished/,
      )
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt,
            headers: await host.request(),
          }),
        ),
        /recovery/,
      )
    },
    {
      async prompt(params, client) {
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: { sessionUpdate: "tool_call", toolCallId: "unfinished", title: "Still running" },
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("maps ACP stop reasons honestly, without fabricated usage or another host tool step", async () => {
  for (const [raw, unified] of [
    ["max_tokens", "length"],
    ["max_turn_requests", "length"],
    ["refusal", "content-filter"],
  ] as const) {
    await withRuntime(
      async (host) => {
        const model = await host.model()
        const parts = await collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        )
        assert.deepEqual(parts.at(-1)?.type === "finish" && parts.at(-1), {
          type: "finish",
          finishReason: { unified, raw },
          usage: {
            inputTokens: {
              total: undefined,
              noCache: undefined,
              cacheRead: undefined,
              cacheWrite: undefined,
            },
            outputTokens: { total: undefined, text: undefined, reasoning: undefined },
          },
        })
      },
      { prompt: async () => ({ stopReason: raw }) },
    )
  }
})

test("refuses an unoffered model and model fallback instead of silently substituting one", async () => {
  await withRuntime(async (host) => {
    const model = await host.model("invented")
    await assert.rejects(
      collect(
        (
          await model.doStream({
            prompt,
            headers: await host.request({
              model: { providerID: PROVIDER_ID, id: Model.ID.make("invented") },
            }),
          })
        ).stream,
      ),
      /absent/,
    )
  })
  await withRuntime(
    async (host) => {
      const model = await host.model()
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        ),
        /changed the selected model/,
      )
    },
    {
      async prompt(params, client) {
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "config_option_update",
            configOptions: config("second-fixture-model"),
          },
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("an adapter abort while awaiting host permission cannot become an approval", async () => {
  const asked = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<acp.PromptResponse>()
  const decisions: acp.RequestPermissionResponse[] = []
  await withRuntime(
    async (host) => {
      host.state.decision = "wait"
      host.state.onAssert = () => asked.resolve()
      const model = await host.model()
      const abort = new AbortController()
      const pending = collect(
        (
          await model.doStream({
            prompt,
            headers: await host.request(),
            abortSignal: abort.signal,
          })
        ).stream,
      )
      const failure = assert.rejects(pending, /Permission cancelled/)
      await asked.promise
      abort.abort(new Error("Permission cancelled"))
      await failure
      assert.equal(host.state.assertions.length, 1)
      assert.ok(decisions.every((decision) => decision.outcome.outcome === "cancelled"))
    },
    {
      async prompt(params, client) {
        const pending = client.request(acp.methods.client.session.requestPermission, {
          sessionId: params.sessionId,
          toolCall: { toolCallId: "pending", title: "Waiting for approval" },
          options: [{ optionId: "once", name: "Once", kind: "allow_once" }],
        })
        decisions.push(await pending)
        return finished.promise
      },
      cancel: () => finished.resolve({ stopReason: "cancelled" }),
    },
  )
})

test("a successful provider tool result survives an exact history round trip", async () => {
  await withRuntime(
    async (host) => {
      const model = await host.model()
      const parts = await collect(
        (
          await model.doStream({
            prompt,
            headers: await host.request(),
          })
        ).stream,
      )
      const call = parts.find((part) => part.type === "tool-call")!
      const result = parts.find((part) => part.type === "tool-result")!
      assert.equal(call.type, "tool-call")
      assert.equal(result.type, "tool-result")
      if (call.type !== "tool-call" || result.type !== "tool-result")
        throw new Error("Missing tool")
      await collect(
        (
          await model.doStream({
            prompt: [
              ...prompt,
              {
                role: "assistant",
                content: [
                  {
                    type: "tool-call",
                    toolCallId: call.toolCallId,
                    toolName: call.toolName,
                    input: JSON.parse(call.input),
                    providerExecuted: true,
                  },
                  {
                    type: "tool-result",
                    toolCallId: result.toolCallId,
                    toolName: result.toolName,
                    output: { type: "json", value: result.result },
                  },
                ],
              },
              { role: "user", content: [{ type: "text", text: "Next" }] },
            ],
            headers: await host.request(),
          })
        ).stream,
      )
    },
    {
      async prompt(params, client) {
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: `tool-${
              params.prompt[0]?.type === "text" ? params.prompt[0].text : "none"
            }`,
            title: "AGY completed tool",
            name: "read",
            status: "completed",
            rawInput: { path: "file.ts" },
            rawOutput: "Contents",
          },
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("unload aborts and disposes active ACP work and makes cached models unusable", async () => {
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<acp.PromptResponse>()
  let cancelled = false
  await withRuntime(
    async (host, local, adapter) => {
      const model = await host.model()
      const pending = collect(
        (
          await model.doStream({
            prompt,
            headers: await host.request(),
          })
        ).stream,
      )
      const failure = assert.rejects(pending, /unloaded/)
      await started.promise
      await adapter.close()
      await failure
      assert.equal(cancelled, true)
      assert.equal(local.closed, local.opened.length)
      await assert.rejects(Promise.resolve(model.doStream({ prompt })), /closed/)
    },
    {
      prompt: async () => {
        started.resolve()
        return response.promise
      },
      cancel: () => {
        cancelled = true
        response.resolve({ stopReason: "cancelled" })
      },
    },
  )
})

test("agent errors are terminal and cannot trigger an automatic replacement/replay", async () => {
  let prompts = 0
  await withRuntime(
    async (host, local) => {
      const model = await host.model()
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        ),
        /Internal error/,
      )
      await assert.rejects(
        Promise.resolve(
          model.doStream({
            prompt,
            headers: await host.request(),
          }),
        ),
        /recovery/,
      )
      assert.equal(prompts, 1)
      assert.equal(local.opened.length, 2)
    },
    {
      prompt: async () => {
        prompts++
        throw new Error("Agent request failed")
      },
    },
  )
})

test("unknown tool updates and excessive buffered output fail closed", async () => {
  for (const [update, expected] of [
    [{ sessionUpdate: "tool_call_update", toolCallId: "unknown", status: "completed" }, /Unknown/],
    [
      {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "x".repeat(1_048_577) },
      },
      /bounded stream buffer/,
    ],
  ] as [acp.SessionUpdate, RegExp][]) {
    await withRuntime(
      async (host) => {
        const model = await host.model()
        const result = await model.doStream({ prompt, headers: await host.request() })
        await assert.rejects(collect(result.stream), expected)
      },
      {
        async prompt(params, client) {
          await client.notify(acp.methods.client.session.update, {
            sessionId: params.sessionId,
            update,
          })
          return { stopReason: "end_turn" }
        },
      },
    )
  }
})

test("mode verification is explicit and malformed or ambiguous initial state never authorizes a mode", () => {
  assert.throws(() => requireModeContract(undefined), /explicit expected mode/)
  assert.throws(
    () =>
      requireModeContract({
        ...fixtureModeContract,
        expectedModeID: "friendly-name",
        verification: "",
      }),
    /mode-semantics verification/,
  )
  for (const modes of [
    undefined,
    null,
    {},
    { currentModeId: "", availableModes: [] },
    { currentModeId: fixtureModeContract.expectedModeID, availableModes: "not-an-array" },
    { currentModeId: fixtureModeContract.expectedModeID, availableModes: [{ id: "" }] },
    {
      currentModeId: fixtureModeContract.expectedModeID,
      availableModes: [
        { id: fixtureModeContract.expectedModeID },
        { id: fixtureModeContract.expectedModeID },
      ],
    },
  ]) {
    assert.throws(
      () => assertInitialMode({ modes } as never, fixtureModeContract),
      /absent|malformed|ambiguous/,
    )
  }
})

test("registration without a verified mode contract cannot open any ACP process or publish models", async () => {
  const host = mockHost()
  let opened = 0
  await assert.rejects(
    Effect.runPromise(
      Effect.scoped(
        registerAcpProvider(host.ctx, {
          open: async () => {
            opened++
            throw new Error("Must never open")
          },
          modeContract: undefined,
        } as never),
      ),
    ),
    /explicit expected mode/,
  )
  assert.equal(opened, 0)
  assert.equal(host.inventories.length, 0)
})

for (const [label, modes] of [
  ["absent", undefined],
  ["null", null],
  ["empty current", { currentModeId: "", availableModes: [{ id: "other", name: "Build" }] }],
  [
    "unknown current",
    { currentModeId: "unknown", availableModes: [{ id: "other", name: "Build" }] },
  ],
  [
    "unsupported but friendly named",
    {
      currentModeId: "unverified",
      availableModes: [{ id: "unverified", name: "Safe Build" }],
    },
  ],
  [
    "ambiguous duplicate",
    {
      currentModeId: fixtureModeContract.expectedModeID,
      availableModes: [
        { id: fixtureModeContract.expectedModeID, name: "One" },
        { id: fixtureModeContract.expectedModeID, name: "Two" },
      ],
    },
  ],
  [
    "no available modes",
    {
      currentModeId: fixtureModeContract.expectedModeID,
      availableModes: [],
    },
  ],
] as const) {
  test(`initial ACP mode ${label} is rejected with zero user prompts or host permission assertions`, async () => {
    let prompts = 0
    await withRuntime(
      async (host) => {
        const model = await host.model()
        await assert.rejects(
          collect(
            (
              await model.doStream({
                prompt,
                headers: await host.request(),
              })
            ).stream,
          ),
          /ACP initial/,
        )
        assert.equal(prompts, 0)
        assert.equal(host.state.assertions.length, 0)
      },
      {
        newSession: () =>
          ({
            sessionId: "initial-mode-regression",
            configOptions: config(),
            ...(modes !== undefined ? { modes: structuredClone(modes) } : {}),
          }) as acp.NewSessionResponse,
        prompt: async () => {
          prompts++
          return { stopReason: "end_turn" }
        },
      },
    )
  })
}

test("initial config-option modes are rejected rather than inferred equivalent to legacy mode IDs", async () => {
  let prompts = 0
  await withRuntime(
    async (host) => {
      const model = await host.model()
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        ),
        /config-option modes/,
      )
      assert.equal(prompts, 0)
      assert.equal(host.state.assertions.length, 0)
    },
    {
      newSession: () => ({
        sessionId: "config-mode-regression",
        modes: {
          currentModeId: fixtureModeContract.expectedModeID,
          availableModes: [{ id: fixtureModeContract.expectedModeID, name: "Fixture" }],
        },
        configOptions: [
          ...config(),
          {
            id: "independent-mode-namespace",
            name: "Mode",
            category: "mode",
            type: "select",
            currentValue: "some-value",
            options: [{ value: "some-value", name: "Build" }],
          },
        ],
      }),
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("the explicitly attested fixture mode allows exactly the intended prompt, not real AGY modes", async () => {
  let prompts = 0
  await withRuntime(
    async (host, local) => {
      const model = await host.model()
      await collect((await model.doStream({ prompt, headers: await host.request() })).stream)
      assert.equal(prompts, 1)
      assert.deepEqual(local.opened[1]?.modeContract, fixtureModeContract)
      assert.deepEqual(
        local.opened[0]?.modeContract,
        fixtureModeContract,
        "Metadata discovery must use the same verified fixture contract",
      )
    },
    {
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("a matching fixture mode ID does not authorize a different or unidentified agent version", async () => {
  for (const agentInfo of [
    undefined,
    { ...fixtureModeContract.agent, version: "unverified-version" },
  ]) {
    let prompts = 0
    await withRuntime(
      async (host) => {
        const model = await host.model()
        await assert.rejects(
          collect(
            (
              await model.doStream({
                prompt,
                headers: await host.request(),
              })
            ).stream,
          ),
          /identity\/version.*verification/,
        )
        assert.equal(prompts, 0)
        assert.equal(host.state.assertions.length, 0)
      },
      {
        initialize: async () => ({
          protocolVersion: acp.PROTOCOL_VERSION,
          agentCapabilities: { sessionCapabilities: { systemPrompt: {} } },
          ...(agentInfo ? { agentInfo } : {}),
        }),
        prompt: async () => {
          prompts++
          return { stopReason: "end_turn" }
        },
      },
    )
  }
})

test("a mode notification before session/new returns cannot bypass initial verification", async () => {
  let prompts = 0
  await withRuntime(
    async (host) => {
      const model = await host.model()
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        ),
        /mode update.*before initial/,
      )
      assert.equal(prompts, 0)
      assert.equal(host.state.assertions.length, 0)
    },
    {
      async newSession(_params, client) {
        await client.notify(acp.methods.client.session.update, {
          sessionId: "early-mode-regression",
          update: {
            sessionUpdate: "current_mode_update",
            currentModeId: fixtureModeContract.expectedModeID,
          },
        })
        return {
          sessionId: "early-mode-regression",
          configOptions: config(),
          modes: {
            currentModeId: fixtureModeContract.expectedModeID,
            availableModes: [{ id: fixtureModeContract.expectedModeID, name: "Fixture" }],
          },
        }
      },
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("a mode update during model selection stops the connection before any user prompt", async () => {
  let prompts = 0
  await withRuntime(
    async (host) => {
      const model = await host.model("second-fixture-model")
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request({
                model: { providerID: PROVIDER_ID, id: Model.ID.make("second-fixture-model") },
              }),
            })
          ).stream,
        ),
        /mode updates/,
      )
      assert.equal(prompts, 0)
      assert.equal(host.state.assertions.length, 0)
    },
    {
      async configure(params, client) {
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: { sessionUpdate: "current_mode_update", currentModeId: "unverified" },
        })
        return { configOptions: config("second-fixture-model") }
      },
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("a config-option mode introduced by model selection is rejected before any user prompt", async () => {
  let prompts = 0
  await withRuntime(
    async (host) => {
      const model = await host.model("second-fixture-model")
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request({
                model: { providerID: PROVIDER_ID, id: Model.ID.make("second-fixture-model") },
              }),
            })
          ).stream,
        ),
        /config-option modes/,
      )
      assert.equal(prompts, 0)
      assert.equal(host.state.assertions.length, 0)
    },
    {
      configure: () => ({
        configOptions: [
          ...config("second-fixture-model"),
          {
            id: "new-mode-selector",
            name: "Mode",
            category: "mode",
            type: "select",
            currentValue: "another-namespace",
            options: [{ value: "another-namespace", name: "Build" }],
          },
        ],
      }),
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("a same-ID mode update while idle prevents a follow-up prompt", async () => {
  let prompts = 0
  let activeClient: acp.AgentContext | undefined
  await withRuntime(
    async (host) => {
      const model = await host.model()
      await collect((await model.doStream({ prompt, headers: await host.request() })).stream)
      await activeClient!.notify(acp.methods.client.session.update, {
        sessionId: "idle-mode-regression",
        update: {
          sessionUpdate: "current_mode_update",
          currentModeId: fixtureModeContract.expectedModeID,
        },
      })
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt: [
                ...prompt,
                { role: "assistant", content: [] },
                { role: "user", content: [{ type: "text", text: "Must not send" }] },
              ],
              headers: await host.request(),
            })
          ).stream,
        ),
        /mode updates/,
      )
      assert.equal(prompts, 1)
      assert.equal(host.state.assertions.length, 0)
    },
    {
      newSession: (_params, client) => {
        activeClient = client
        return {
          sessionId: "idle-mode-regression",
          configOptions: config(),
          modes: {
            currentModeId: fixtureModeContract.expectedModeID,
            availableModes: [{ id: fixtureModeContract.expectedModeID, name: "Fixture" }],
          },
        }
      },
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("an in-turn mode update closes the connection before queued permission/tool activity can proceed", async () => {
  await withRuntime(
    async (host) => {
      const model = await host.model()
      await assert.rejects(
        collect(
          (
            await model.doStream({
              prompt,
              headers: await host.request(),
            })
          ).stream,
        ),
        /mode updates/,
      )
      assert.equal(host.state.assertions.length, 0)
    },
    {
      async prompt(params, client) {
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: { sessionUpdate: "current_mode_update", currentModeId: "unverified" },
        })
        await client
          .request(acp.methods.client.session.requestPermission, {
            sessionId: params.sessionId,
            toolCall: { toolCallId: "must-not-ask", title: "Unverified mode" },
            options: [{ optionId: "once", kind: "allow_once", name: "Once" }],
          })
          .catch(() => undefined)
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("supported fixture discovery receives its contract, closes, and publishes only validated models", async () => {
  const host = mockHost()
  let prompts = 0
  const local = localSessions(
    {},
    {
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
  await Effect.runPromise(
    Effect.scoped(
      registerAcpProvider(host.ctx, {
        open: local.open,
        modeContract: fixtureModeContract,
      }),
    ),
  )
  assert.deepEqual(local.opened[0]?.modeContract, fixtureModeContract)
  assert.equal(local.closed, 1)
  assert.equal(local.opened.length, 1)
  assert.deepEqual(
    host.inventories.flatMap((inventory) => inventory.models.map((model) => model.id)),
    ["real-fixture-model", "second-fixture-model"],
  )
  assert.equal(host.inventories.length, 1)
  assert.equal(prompts, 0)
  assert.equal(host.state.assertions.length, 0)
})

async function rejectInjectedDiscovery(
  mutate: (session: OwnedSession) => OwnedSession,
  expected: RegExp,
  expectedCatalogReads: number,
) {
  const host = mockHost()
  let prompts = 0
  let catalogReads = 0
  const local = localSessions(
    {},
    {
      prompt: async () => {
        prompts++
        return { stopReason: "end_turn" }
      },
    },
  )
  const open: OpenSession = async (input) => {
    assert.deepEqual(input.modeContract, fixtureModeContract)
    // Deliberately ignore the supplied contract. Registration must inspect the
    // returned live session, not trust a typed opener to enforce these options.
    const { modeContract: _ignored, ...unchecked } = input
    const session = mutate(await local.open(unchecked))
    return {
      ...session,
      get configOptions() {
        catalogReads++
        return session.configOptions
      },
    }
  }
  await assert.rejects(
    Effect.runPromise(
      Effect.scoped(
        registerAcpProvider(host.ctx, {
          open,
          modeContract: fixtureModeContract,
        }),
      ),
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      // Effect.tryPromise retains the validation failure as Error.cause.
      assert.match(error.cause instanceof Error ? error.cause.message : error.message, expected)
      return true
    },
  )
  assert.equal(local.opened.length, 1)
  assert.equal(local.closed, 1, "Rejected discovery must be closed")
  assert.equal(host.inventories.length, 0, "No provider or picker inventory may be published")
  assert.equal(host.sessionHooks.size, 0, "No request hooks may be installed on discovery failure")
  assert.equal(prompts, 0)
  assert.equal(host.state.assertions.length, 0)
  assert.equal(catalogReads, expectedCatalogReads)
}

const discoveryRejections: {
  label: string
  mutate: (session: OwnedSession) => OwnedSession
  expected: RegExp
  catalogReads: number
}[] = [
  {
    label: "missing identity",
    mutate: (session) => ({
      ...session,
      initialization: { protocolVersion: acp.PROTOCOL_VERSION },
    }),
    expected: /identity\/version/,
    catalogReads: 0,
  },
  {
    label: "mismatched identity",
    mutate: (session) => ({
      ...session,
      initialization: {
        ...session.initialization,
        agentInfo: { ...fixtureModeContract.agent, name: "unverified-fixture-agent" },
      },
    }),
    expected: /identity\/version/,
    catalogReads: 0,
  },
  {
    label: "mismatched version",
    mutate: (session) => ({
      ...session,
      initialization: {
        ...session.initialization,
        agentInfo: { ...fixtureModeContract.agent, version: "unverified-fixture-version" },
      },
    }),
    expected: /identity\/version/,
    catalogReads: 0,
  },
  {
    label: "absent initial modes",
    mutate: (session) => {
      const { modes: _absent, ...initial } = session.session
      return { ...session, session: initial }
    },
    expected: /mode state is absent/,
    catalogReads: 0,
  },
  {
    label: "malformed initial modes",
    mutate: (session) => ({ ...session, session: { ...session.session, modes: {} as never } }),
    expected: /mode state is absent or malformed/,
    catalogReads: 0,
  },
  {
    label: "ambiguous initial modes",
    mutate: (session) => ({
      ...session,
      session: {
        ...session.session,
        modes: {
          currentModeId: fixtureModeContract.expectedModeID,
          availableModes: [
            { id: fixtureModeContract.expectedModeID, name: "Fixture" },
            { id: fixtureModeContract.expectedModeID, name: "Duplicate fixture" },
          ],
        },
      },
    }),
    expected: /malformed or ambiguous/,
    catalogReads: 0,
  },
  {
    label: "unlisted current mode",
    mutate: (session) => ({
      ...session,
      session: {
        ...session.session,
        modes: {
          ...session.session.modes!,
          currentModeId: "unlisted-fixture-mode",
        },
      },
    }),
    expected: /not uniquely advertised/,
    catalogReads: 0,
  },
  {
    label: "unsupported current mode despite a friendly label",
    mutate: (session) => ({
      ...session,
      session: {
        ...session.session,
        modes: {
          currentModeId: "unverified-fixture-mode",
          availableModes: [{ id: "unverified-fixture-mode", name: "Safe Build" }],
        },
      },
    }),
    expected: /does not match.*expected mode/,
    catalogReads: 0,
  },
  {
    label: "initial mode config selector",
    mutate: (session) => ({
      ...session,
      session: {
        ...session.session,
        configOptions: [
          ...config(),
          {
            id: "fixture-config-mode",
            name: "Mode",
            category: "mode",
            type: "select",
            currentValue: "fixture-value",
            options: [{ value: "fixture-value", name: "Build" }],
          },
        ],
      },
    }),
    expected: /config-option modes/,
    catalogReads: 0,
  },
  {
    label: "absent initial config",
    mutate: (session) => {
      const { configOptions: _absent, ...initial } = session.session
      return { ...session, session: initial }
    },
    expected: /initial configuration is absent or malformed/,
    catalogReads: 0,
  },
  {
    label: "invalid initial model config",
    mutate: (session) => ({
      ...session,
      session: {
        ...session.session,
        configOptions: config("unlisted-initial-fixture-model"),
      },
    }),
    expected: /valid current model/,
    catalogReads: 0,
  },
  {
    label: "malformed initial config",
    mutate: (session) => ({
      ...session,
      session: {
        ...session.session,
        configOptions: {} as never,
      },
    }),
    expected: /initial configuration is absent or malformed/,
    catalogReads: 0,
  },
  {
    label: "live mode config selector",
    mutate: (session) => ({
      ...session,
      get configOptions(): acp.SessionConfigOption[] {
        return [
          ...config(),
          {
            id: "fixture-config-mode",
            name: "Mode",
            category: "mode",
            type: "select",
            currentValue: "fixture-value",
            options: [{ value: "fixture-value", name: "Build" }],
          },
        ]
      },
    }),
    expected: /config-option modes/,
    catalogReads: 1,
  },
  {
    label: "missing live config",
    mutate: (session) => ({
      ...session,
      get configOptions() {
        return undefined as never
      },
    }),
    expected: /configuration is absent or malformed/,
    catalogReads: 1,
  },
  {
    label: "malformed live config",
    mutate: (session) => ({
      ...session,
      get configOptions() {
        return {} as never
      },
    }),
    expected: /configuration is absent or malformed/,
    catalogReads: 1,
  },
  {
    label: "absent model selector",
    mutate: (session) => ({
      ...session,
      get configOptions() {
        return []
      },
    }),
    expected: /unambiguous model select/,
    catalogReads: 1,
  },
  {
    label: "unknown current model",
    mutate: (session) => ({
      ...session,
      get configOptions() {
        return config("unlisted-fixture-model")
      },
    }),
    expected: /valid current model/,
    catalogReads: 1,
  },
  {
    label: "ambiguous model selectors",
    mutate: (session) => ({
      ...session,
      get configOptions() {
        return [...config(), ...config()]
      },
    }),
    expected: /unambiguous model select/,
    catalogReads: 1,
  },
  {
    label: "closed connection",
    mutate: (session) => ({
      ...session,
      signal: AbortSignal.abort(new Error("Fixture discovery closed")),
    }),
    expected: /Fixture discovery closed/,
    catalogReads: 0,
  },
]

for (const { label, mutate, expected, catalogReads } of discoveryRejections) {
  test(`discovery rejects ${label} from an unchecked opener with zero registration`, async () => {
    await rejectInjectedDiscovery(mutate, expected, catalogReads)
  })
}
