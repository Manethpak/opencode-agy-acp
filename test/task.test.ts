import assert from "node:assert/strict"
import { resolve } from "node:path"
import test from "node:test"
import * as acp from "@agentclientprotocol/sdk"
import { Agent, Tool } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { connectSession } from "../src/acp/session.js"
import type { AntigravityOptions } from "../src/acp/process.js"
import { type TaskModeContract } from "../src/acp/task-modes.js"
import { registerAgyTask, type TaskInput, type TaskOptions } from "../src/task/register.js"
import { TASK_ACTION, TASK_PERMISSION_ACTION } from "../src/task/host.js"
import type { TaskRunner } from "../src/task/runner.js"
import { fakeAgent, type FakeAgentOptions } from "./helpers/fake-agent.js"
import { taskHost } from "./helpers/task-host.js"

const contract: TaskModeContract = {
  agent: { name: "task-fixture", version: "task-fixture-v1" },
  expectedModeID: "fixture-reviewed",
  verification: "Fake only: fixed fixture mode with permission requests. Not an AGY mode claim.",
  representation: { type: "config", configID: "fixture-mode" },
}
const input: TaskInput = {
  task: "Inspect the sample and report.",
  constraints: ["Do not change files."],
  model: { name: "Fixture Two" },
}
function configs(model = "fixture-one", mode = contract.expectedModeID): acp.SessionConfigOption[] {
  return [
    {
      id: "fixture-mode",
      category: "mode",
      name: "Mode",
      type: "select",
      currentValue: mode,
      options: [
        { value: contract.expectedModeID, name: "Fixture only" },
        { value: "fixture-auto", name: "Not authorized" },
      ],
    },
    {
      id: "fixture-model",
      category: "model",
      name: "Models",
      type: "select",
      currentValue: model,
      options: [
        { value: "fixture-one", name: "Fixture One" },
        { value: "fixture-two", name: "Fixture Two" },
      ],
    },
  ]
}
function localSessions(overrides: FakeAgentOptions = {}) {
  const opened: AntigravityOptions[] = []
  const creations: acp.NewSessionRequest[] = []
  const prompts: acp.PromptRequest[] = []
  const selections: acp.SetSessionConfigOptionRequest[] = []
  const peers: ReturnType<typeof fakeAgent>[] = []
  let closed = 0
  return {
    opened,
    creations,
    prompts,
    selections,
    peers,
    get closed() {
      return closed
    },
    open: async (options: AntigravityOptions) => {
      opened.push(options)
      const sessionID = `task-${opened.length}`
      const fake = fakeAgent({
        initialize: async () => ({
          protocolVersion: acp.PROTOCOL_VERSION,
          agentInfo: contract.agent,
        }),
        onNew: (params) => creations.push(params),
        newSession: () => ({ sessionId: sessionID, configOptions: configs() }),
        configure: (params) => {
          selections.push(params)
          return { configOptions: configs(params.value as string) }
        },
        prompt: async (params, client) => {
          prompts.push(params)
          await client.notify(acp.methods.client.session.update, {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Final worker report." },
            },
          })
          return { stopReason: "end_turn" }
        },
        ...overrides,
      })
      peers.push(fake)
      let session
      try {
        session = await connectSession(fake.stream, options)
      } catch (error) {
        fake.disconnect()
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
          fake.disconnect()
        },
      }
    },
  }
}
async function withTask(
  callback: (
    host: ReturnType<typeof taskHost>,
    local: ReturnType<typeof localSessions>,
    runner: TaskRunner,
  ) => Promise<void>,
  fakeOptions: FakeAgentOptions = {},
  options: Partial<TaskOptions> = {},
) {
  const host = taskHost()
  const local = localSessions(fakeOptions)
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const runner = yield* registerAgyTask(host.ctx, {
          localExecution: true,
          modeContract: contract,
          open: local.open,
          ...options,
        })
        yield* Effect.promise(() => callback(host, local, runner))
      }),
    ),
  )
  assert.equal(local.closed, local.opened.length, "Every opened fake connection must be disposed")
  assert.equal(host.disposals, 1)
}
const update = (client: acp.AgentContext, sessionId: string, value: acp.SessionUpdate) =>
  client.notify(acp.methods.client.session.update, { sessionId, update: value })

test("task registers a public tool only; setup does not discover models or start processes", async () => {
  await withTask(async (host, local) => {
    assert.equal(host.definition.name, "agy_task")
    assert.deepEqual(host.definition.options, { codemode: false, permission: TASK_ACTION })
    assert.equal(local.opened.length, 0)
    assert.equal(host.inventories.length, 0)
    assert.equal(host.sessionHooks.size, 0)
  })
})

test("the pinned host's exact default Build question suffix is supported", async () => {
  await withTask(async (host, local) => {
    host.state.agent = {
      ...host.state.agent,
      permissions: [
        ...host.state.agent.permissions,
        { action: "question", resource: "*", effect: "allow" },
      ],
    }
    const result = await host.invoke(input)
    assert.equal(result.status, "completed")
    assert.equal(local.prompts.length, 1)
  })
})

test("the standalone host's browser deny rules remain a hard authority rejection", async () => {
  await withTask(async (host, local) => {
    host.state.agent = {
      ...host.state.agent,
      permissions: [
        ...host.state.agent.permissions,
        { action: "question", resource: "*", effect: "allow" },
        { action: "browser", resource: "*", effect: "deny" },
        { action: "skill", resource: "browser", effect: "deny" },
      ],
    }
    assert.equal((await host.invoke(input)).code, "unsupported_context")
    assert.equal(local.opened.length, 0)
    assert.equal(host.state.assertions.length, 0)
  })
})

for (const rule of [
  { action: "question", resource: "*", effect: "deny" as const },
  { action: "edit", resource: "*", effect: "allow" as const },
  { action: "question", resource: "custom-resource", effect: "allow" as const },
]) {
  test(`native Build compatibility never accepts an extra ${rule.action}/${rule.resource}/${rule.effect} rule`, async () => {
    await withTask(async (host, local) => {
      host.state.agent = {
        ...host.state.agent,
        permissions: [...host.state.agent.permissions, rule],
      }
      assert.equal((await host.invoke(input)).code, "unsupported_context")
      assert.equal(local.opened.length, 0)
    })
  })
}

test("one standalone task selects a live model and needs no systemPrompt capability", async () => {
  await withTask(async (host, local) => {
    const result = await host.invoke(input)
    assert.equal(result.status, "completed")
    assert.equal(result.modelID, "fixture-two")
    assert.equal(result.text, "Final worker report.")
    assert.equal(local.opened.length, 1)
    assert.equal(local.closed, 1)
    assert.deepEqual(
      local.selections.map(({ configId, value }) => ({ configId, value })),
      [{ configId: "fixture-model", value: "fixture-two" }],
    )
    assert.equal(local.creations[0]?.systemPrompt, undefined)
    assert.equal(local.opened[0]?.systemPrompt, undefined)
    assert.equal(local.creations[0]?.cwd, host.state.directory)
    assert.equal(local.prompts.length, 1)
    assert.match(JSON.stringify(local.prompts[0]), /Do not change files/)
    assert.ok(host.progress.length > 0 && host.progress.length <= 32)
    assert.equal(host.state.evaluations[0]?.effect, "ask")
    const assertion = host.state.assertions[0] as { source: unknown; save: unknown }
    assert.deepEqual(assertion.source, { type: "tool", messageID: "host-message", id: "host-call" })
    assert.deepEqual(assertion.save, [])
    await host.invoke(input)
    assert.equal(local.opened.length, 2, "No follow-up/session reuse")
    assert.notEqual(local.prompts[0]?.sessionId, local.prompts[1]?.sessionId)
  })
})

test("explicit mode selector ID works without optional category metadata and with legacy modes also present", async () => {
  await withTask(
    async (host) => {
      assert.equal((await host.invoke(input)).status, "completed")
    },
    {
      newSession: () => ({
        sessionId: "mixed-session",
        configOptions: configs().map((option) =>
          option.id === "fixture-mode" ? { ...option, category: null } : option,
        ),
        modes: {
          currentModeId: "unrelated-legacy-id",
          availableModes: [{ id: "unrelated-legacy-id", name: "Legacy" }],
        },
      }),
    },
  )
})

for (const [name, modeConfigs] of [
  ["missing", configs().slice(1)],
  ["wrong", configs("fixture-one", "fixture-auto")],
  ["ambiguous", [...configs(), { ...configs()[0]!, id: "second-mode" }]],
  ["duplicate", [...configs(), configs()[0]!]],
] as const) {
  test(`task rejects ${name} config mode before prompting`, async () => {
    await withTask(
      async (host, local) => {
        const result = await host.invoke(input)
        assert.equal(result.code, "mode_rejected")
        assert.equal(local.prompts.length, 0)
      },
      { newSession: () => ({ sessionId: "bad-mode", configOptions: [...modeConfigs] }) },
    )
  })
}

test("runtime identity cannot be authorized by a friendly mode name", async () => {
  await withTask(
    async (host, local) => {
      assert.equal((await host.invoke(input)).code, "mode_rejected")
      assert.equal(local.creations.length, 0)
    },
    {
      initialize: async () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        agentInfo: { name: "different", version: contract.agent.version },
      }),
    },
  )
})

test("early config changes cannot bypass initial task mode verification", async () => {
  await withTask(
    async (host) => {
      assert.equal((await host.invoke(input)).code, "mode_rejected")
    },
    {
      newSession: async (_params, client) => {
        await update(client, "early", {
          sessionUpdate: "config_option_update",
          configOptions: configs(),
        })
        return { sessionId: "early", configOptions: configs() }
      },
    },
  )
})

test("task detects a mode change hidden in model-selection acknowledgement", async () => {
  await withTask(
    async (host, local) => {
      assert.equal((await host.invoke(input)).code, "mode_rejected")
      assert.equal(local.prompts.length, 0)
    },
    { configure: () => ({ configOptions: configs("fixture-two", "fixture-auto") }) },
  )
})

test("task detects mode changes during execution", async () => {
  await withTask(
    async (host) => {
      assert.equal((await host.invoke(input)).code, "mode_rejected")
    },
    {
      prompt: async (params, client) => {
        await update(client, params.sessionId, {
          sessionUpdate: "config_option_update",
          configOptions: configs("fixture-two", "fixture-auto"),
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("task rejects model fallback during execution", async () => {
  await withTask(
    async (host) => {
      assert.equal((await host.invoke(input)).code, "model_changed")
    },
    {
      prompt: async (params, client) => {
        await update(client, params.sessionId, {
          sessionUpdate: "config_option_update",
          configOptions: configs("fixture-one"),
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("model selection must be acknowledged; no prompt on mismatch", async () => {
  await withTask(
    async (host, local) => {
      assert.equal((await host.invoke(input)).status, "failed")
      assert.equal(local.prompts.length, 0)
    },
    { configure: () => ({ configOptions: configs() }) },
  )
})

test("unresolved Hydrogen has actionable bounded live choices and no invented alias", async () => {
  await withTask(async (host, local) => {
    const result = await host.invoke({ ...input, model: { name: "Hydrogen" } })
    assert.equal(result.code, "model_unresolved")
    assert.match(result.message, /fixture-one/)
    assert.equal(local.selections.length, 0)
    assert.equal(local.prompts.length, 0)
  })
})

test("duplicate display names fail, but an exact offered ID resolves safely", async () => {
  const duplicate = configs().map((option) =>
    option.id === "fixture-model" && option.type === "select"
      ? {
          ...option,
          options: [
            { value: "fixture-one", name: "Same" },
            { value: "fixture-two", name: "Same" },
          ],
        }
      : option,
  )
  await withTask(
    async (host) => {
      assert.equal(
        (await host.invoke({ ...input, model: { name: "same" } })).code,
        "model_unresolved",
      )
      assert.equal(
        (await host.invoke({ ...input, model: { id: "fixture-one" } })).status,
        "completed",
      )
    },
    { newSession: () => ({ sessionId: "duplicate-names", configOptions: duplicate }) },
  )
})

const permissionOptions: acp.PermissionOption[] = [
  { optionId: "once", kind: "allow_once", name: "Allow once" },
  { optionId: "forever", kind: "allow_always", name: "Always" },
  { optionId: "reject", kind: "reject_once", name: "Reject" },
]
for (const policy of ["default", "approve", "reject", "deny"] as const) {
  test(`task ACP permission policy: ${policy}`, async () => {
    let decision: acp.RequestPermissionResponse | undefined
    await withTask(
      async (host) => {
        host.state.decision = policy === "reject" ? "reject" : "allow"
        // Admission is independently approved; alter decision only for the ACP action.
        host.state.onAssert = () => {
          const last = host.state.assertions.at(-1) as { action: string }
          if (last.action === TASK_PERMISSION_ACTION)
            host.state.decision =
              policy === "deny" ? "deny" : policy === "reject" ? "reject" : "allow"
          else host.state.decision = "allow"
        }
        const result = await host.invoke(input)
        assert.equal(result.status, policy === "approve" ? "completed" : "failed")
        assert.equal(result.permissionApprovals, policy === "approve" ? 1 : 0)
        assert.deepEqual(decision, {
          outcome: { outcome: "selected", optionId: policy === "approve" ? "once" : "reject" },
        })
        assert.equal(host.state.assertions.length, policy === "default" ? 1 : 2)
        for (const evaluation of host.state.evaluations) {
          assert.equal(
            evaluation.effect,
            evaluation.action === TASK_PERMISSION_ACTION && policy === "deny" ? "deny" : "ask",
          )
        }
      },
      {
        prompt: async (params, client) => {
          decision = await client.request(acp.methods.client.session.requestPermission, {
            sessionId: params.sessionId,
            options: permissionOptions,
            toolCall: { toolCallId: "acp-tool", title: "Untrusted agent-provided action" },
          })
          return { stopReason: "end_turn" }
        },
      },
      policy === "default" ? {} : { permissions: "ask" },
    )
  })
}

test("admission permission denial is not converted to successful tool content", async () => {
  await withTask(async (host, local) => {
    host.state.decision = "deny"
    await assert.rejects(host.invoke(input), /not authorized/)
    assert.equal(local.opened.length, 0)
  })
})

for (const [name, change] of [
  [
    "Plan",
    (host: ReturnType<typeof taskHost>) => {
      host.state.agent = Agent.Info.default(Agent.ID.make("plan"))
    },
  ],
  [
    "custom permissions",
    (host: ReturnType<typeof taskHost>) => {
      host.state.permissions = [{}]
    },
  ],
  [
    "custom instructions",
    (host: ReturnType<typeof taskHost>) => {
      host.state.agent = { ...host.state.agent, system: "Read only" }
    },
  ],
  [
    "fork",
    (host: ReturnType<typeof taskHost>) => {
      host.state.fork = {}
    },
  ],
  [
    "child session",
    (host: ReturnType<typeof taskHost>) => {
      host.state.parentID = "parent"
    },
  ],
] as const) {
  test(`task rejects unsupported host ${name} without starting ACP`, async () => {
    await withTask(async (host, local) => {
      change(host)
      assert.equal((await host.invoke(input)).code, "unsupported_context")
      assert.equal(local.opened.length, 0)
    })
  })
}

test("model-supplied directories/session identity and unknown input are rejected", async () => {
  await withTask(async (host, local) => {
    const result = await host.invoke({
      ...input,
      cwd: "/different",
      sessionID: "other",
    } as TaskInput)
    assert.equal(result.code, "invalid_input")
    assert.equal(local.opened.length, 0)
  })
})

test("concurrent host sessions use their own authorized directories, not plugin location", async () => {
  await withTask(async (host, local) => {
    const a = resolve("fixture-session-a")
    const b = resolve("fixture-session-b")
    host.directories.set("host-a", a)
    host.directories.set("host-b", b)
    const results = await Promise.all([
      host.invoke(input),
      host.invoke(input, { sessionID: "host-b" as Tool.Context["sessionID"] }),
    ])
    assert.deepEqual(
      results.map((result) => result.status),
      ["completed", "completed"],
    )
    assert.deepEqual(new Set(local.creations.map((creation) => creation.cwd)), new Set([a, b]))
  })
})

test("workspace changes during admission are rejected before process startup", async () => {
  await withTask(async (host, local) => {
    host.state.onAssert = () => {
      host.state.directory = resolve("moved")
    }
    assert.equal((await host.invoke(input)).code, "unsupported_context")
    assert.equal(local.opened.length, 0)
  })
})

test("cooperative stop before startup does not create an ACP worker", async () => {
  await withTask(async (host, local) => {
    const result = await host.invoke(input, { cancel: Effect.void })
    assert.equal(result.status, "cancelled")
    assert.equal(local.opened.length, 0)
  })
})

test("cooperative stop during task sends ACP cancel and closes the fresh worker", async () => {
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<acp.PromptResponse>()
  let cancellations = 0
  await withTask(
    async (host) => {
      const result = await host.invoke(input, { cancel: Effect.promise(() => started.promise) })
      assert.equal(result.status, "cancelled")
      assert.equal(cancellations, 1)
    },
    {
      prompt: async () => {
        started.resolve()
        return response.promise
      },
      cancel: () => {
        cancellations++
        response.resolve({ stopReason: "cancelled" })
      },
    },
  )
})

test("parent interruption awaits worker cleanup instead of abandoning a live promise", async () => {
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<acp.PromptResponse>()
  await withTask(
    async (host, local) => {
      const abort = new AbortController()
      const pending = host.invoke(input, {}, abort.signal)
      const rejected = assert.rejects(pending)
      await started.promise
      abort.abort()
      await rejected
      assert.equal(local.closed, 1)
    },
    {
      prompt: async () => {
        started.resolve()
        return response.promise
      },
      cancel: () => response.resolve({ stopReason: "cancelled" }),
    },
  )
})

test("plugin disposal stops an active worker and rejects later captured tool snapshots", async () => {
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<acp.PromptResponse>()
  await withTask(
    async (host, local, runner) => {
      const work = host.invoke(input)
      await started.promise
      const busy = await host.invoke(input)
      assert.equal(busy.status, "busy")
      await runner.close()
      assert.equal((await work).status, "cancelled")
      assert.equal(local.closed, 1)
      assert.equal((await host.invoke(input)).status, "cancelled")
      assert.equal(local.opened.length, 1)
    },
    {
      prompt: async () => {
        started.resolve()
        return response.promise
      },
      cancel: () => response.resolve({ stopReason: "cancelled" }),
    },
  )
})

test("task deadline is distinct from cancellation and retains partial text", async () => {
  const response = Promise.withResolvers<acp.PromptResponse>()
  await withTask(
    async (host) => {
      const result = await host.invoke(input)
      assert.equal(result.status, "timed_out")
      assert.equal(result.text, "Partial")
      assert.equal(result.sideEffectsPossible, true)
    },
    {
      prompt: async (params, client) => {
        await update(client, params.sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Partial" },
        })
        return response.promise
      },
      cancel: () => response.resolve({ stopReason: "cancelled" }),
    },
    { timeoutMs: 100 },
  )
})

test("text output budget closes the connection and reports output_limit, not completion", async () => {
  await withTask(
    async (host) => {
      const result = await host.invoke(input)
      assert.equal(result.status, "output_limit")
      assert.ok(Buffer.byteLength(result.text) <= 65_536)
    },
    {
      prompt: async (params, client) => {
        await update(client, params.sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "x".repeat(65_537) },
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("failed and unfinished AGY tools cannot become a successful task", async () => {
  await withTask(
    async (host) => {
      const result = await host.invoke(input)
      assert.equal(result.status, "failed")
      assert.equal(result.toolErrors, 1)
    },
    {
      prompt: async (params, client) => {
        await update(client, params.sessionId, {
          sessionUpdate: "tool_call",
          toolCallId: "failed",
          title: "AGY action",
          status: "failed",
        })
        await update(client, params.sessionId, {
          sessionUpdate: "tool_call",
          toolCallId: "unfinished",
          title: "AGY action",
          status: "in_progress",
        })
        return { stopReason: "end_turn" }
      },
    },
  )
})

test("unexpected disconnect is a failed task and worker is still closed", async () => {
  const host = taskHost()
  const local = localSessions({
    prompt: async () => {
      local.peers[0]!.disconnect()
      return new Promise(() => {})
    },
  })
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        yield* registerAgyTask(host.ctx, {
          localExecution: true,
          modeContract: contract,
          open: local.open,
        })
        yield* Effect.promise(async () => assert.equal((await host.invoke(input)).status, "failed"))
      }),
    ),
  )
  assert.equal(local.closed, 1)
})

test("invalid mode/local-execution configuration cannot register an executable tool", async () => {
  const host = taskHost()
  await assert.rejects(
    Effect.runPromise(
      Effect.scoped(
        registerAgyTask(host.ctx, {
          localExecution: true,
          modeContract: { ...contract, verification: "" },
        }),
      ),
    ),
    /explicit/,
  )
  await assert.rejects(
    Effect.runPromise(
      Effect.scoped(
        registerAgyTask(host.ctx, {
          localExecution: false,
          modeContract: contract,
        } as unknown as TaskOptions),
      ),
    ),
    /local-process/,
  )
})

test("task legacy mode contracts remain explicit and separate from config contracts", async () => {
  await withTask(
    async (host) => {
      assert.equal(
        (await host.invoke({ ...input, model: { id: "fixture-one" } })).status,
        "completed",
      )
    },
    {
      newSession: () => ({
        sessionId: "legacy",
        configOptions: configs().slice(1),
        modes: {
          currentModeId: contract.expectedModeID,
          availableModes: [{ id: contract.expectedModeID, name: "Fixture" }],
        },
      }),
    },
    { modeContract: { ...contract, representation: { type: "legacy" } } },
  )
})

test("injected openers cannot bypass task runtime/mode verification", async () => {
  await withTask(
    async (host, local) => {
      assert.equal((await host.invoke(input)).code, "mode_rejected")
      assert.equal(local.prompts.length, 0)
    },
    {},
    {
      open: async () => ({
        signal: new AbortController().signal,
        initialization: { protocolVersion: 1, agentInfo: { name: "unverified", version: "1" } },
        session: { sessionId: "injected", configOptions: configs() },
        configOptions: configs(),
        setConfigOption: async () => {
          throw new Error("Must not select")
        },
        prompt: async () => {
          throw new Error("Must not prompt")
        },
        close: async () => {},
      }),
    },
  )
})

test("tool failure diagnostics never expose raw runtime errors or stderr", async () => {
  await withTask(
    async (host) => {
      const result = await host.invoke(input)
      assert.equal(result.status, "failed")
      assert.doesNotMatch(JSON.stringify(result), /sensitive-fixture-detail/)
    },
    {
      prompt: async () => {
        throw new Error("sensitive-fixture-detail")
      },
    },
  )
})

test("AGY refusal is not reported as task completion", async () => {
  await withTask(
    async (host) => {
      const result = await host.invoke(input)
      assert.equal(result.status, "failed")
      assert.equal(result.stopReason, "refusal")
    },
    { prompt: async () => ({ stopReason: "refusal" }) },
  )
})

test("invalid/always-only ACP permissions cannot become approvals", async () => {
  const decisions: acp.RequestPermissionResponse[] = []
  await withTask(
    async (host) => {
      const result = await host.invoke(input)
      assert.equal(result.permissionApprovals, 0)
      assert.equal(host.state.assertions.length, 1)
      assert.ok(decisions.every((decision) => decision.outcome.outcome === "cancelled"))
    },
    {
      prompt: async (params, client) => {
        for (const options of [
          [permissionOptions[1]!],
          [permissionOptions[0]!, permissionOptions[0]!],
        ]) {
          decisions.push(
            await client.request(acp.methods.client.session.requestPermission, {
              sessionId: params.sessionId,
              options,
              toolCall: { toolCallId: "fixture" },
            }),
          )
        }
        return { stopReason: "end_turn" }
      },
    },
    { permissions: "ask" },
  )
})

test("cancellation while host approval is pending cannot approve an ACP operation", async () => {
  const awaitingPermission = Promise.withResolvers<void>()
  const response = Promise.withResolvers<acp.PromptResponse>()
  await withTask(
    async (host) => {
      host.state.onAssert = () => {
        const last = host.state.assertions.at(-1) as { action: string }
        if (last.action === TASK_PERMISSION_ACTION) {
          host.state.decision = "wait"
          awaitingPermission.resolve()
        }
      }
      const result = await host.invoke(input, {
        cancel: Effect.promise(() => awaitingPermission.promise),
      })
      assert.equal(result.status, "cancelled")
      assert.equal(result.permissionApprovals, 0)
    },
    {
      prompt: async (params, client) => {
        await client
          .request(acp.methods.client.session.requestPermission, {
            sessionId: params.sessionId,
            options: permissionOptions,
            toolCall: { toolCallId: "waiting" },
          })
          .catch(() => {})
        return response.promise
      },
      cancel: () => response.resolve({ stopReason: "cancelled" }),
    },
    { permissions: "ask" },
  )
})

test("cleanup failure is explicit and never looks like successful task completion", async () => {
  await withTask(
    async (host) => {
      assert.equal((await host.invoke(input)).code, "cleanup_failed")
    },
    {},
    {
      open: async (options) => {
        const local = localSessions()
        const session = await local.open(options)
        return {
          ...session,
          get configOptions() {
            return session.configOptions
          },
          close: async () => {
            await session.close()
            throw new Error("Fixture cleanup failure")
          },
        }
      },
    },
  )
})
