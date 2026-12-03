// Loaded ONLY by scripts/test-host.mjs in its isolated fixture host.
import { appendFileSync } from "node:fs"
import { Plugin, Model, Provider } from "@opencode/plugin/effect"
import { Effect } from "effect"

const { registerAgyTask } = await import(process.env.HOST_FIXTURE_TASK_ENTRY)
const audit = (value) =>
  appendFileSync(process.env.HOST_FIXTURE_AUDIT, JSON.stringify(value) + "\n")
const providerID = Provider.ID.make("host-fixture")
const modelID = Model.ID.make("fixture")
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
const finish = (unified) => ({ unified, raw: unified })
const model = {
  specificationVersion: "v3",
  provider: "host-fixture",
  modelId: "fixture",
  supportedUrls: {},
  async doGenerate() {
    audit({ type: "model.generate" })
    return {
      content: [{ type: "text", text: "Fixture title" }],
      finishReason: finish("stop"),
      usage,
      warnings: [],
    }
  },
  async doStream(options) {
    const continued = options.prompt.some((message) => message.role === "tool")
    const scenario = JSON.stringify(options.prompt).match(/HOST_FIXTURE:([a-z-]+)/)?.[1]
    if (!scenario) throw new Error("Fixture requires an explicit scenario")
    const auxiliary = !options.tools?.length
    const toolOffered = options.tools?.some((tool) => tool.name === "agy_task") ?? false
    if (!auxiliary && !toolOffered) throw new Error("Fixture task tool was not offered")
    audit({
      type: "model.stream",
      continued,
      scenario,
      toolOffered,
      auxiliary,
    })
    const input = JSON.stringify({
      task: scenario,
      constraints: ["Local fixture only; no real operations."],
      model: { name: scenario === "unresolved-model" ? "Absent Fixture" : "Process Two" },
      ...(scenario === "extra-cwd" ? { cwd: "/not-authorized" } : {}),
    })
    const parts =
      continued || auxiliary
        ? [
            { type: "text-start", id: "text" },
            { type: "text-delta", id: "text", delta: "Fixture done" },
            { type: "text-end", id: "text" },
          ]
        : [
            { type: "tool-input-start", id: "fixture-call", toolName: "agy_task" },
            { type: "tool-input-delta", id: "fixture-call", delta: input },
            { type: "tool-input-end", id: "fixture-call" },
            { type: "tool-call", toolCallId: "fixture-call", toolName: "agy_task", input },
          ]
    return {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] })
          for (const part of parts) controller.enqueue(part)
          controller.enqueue({
            type: "finish",
            finishReason: finish(continued || auxiliary ? "stop" : "tool-calls"),
            usage,
          })
          controller.close()
        },
      }),
    }
  },
}

export default Plugin.define({
  id: "agy-isolated-host-fixture",
  effect: (ctx) =>
    Effect.gen(function* () {
      audit({ type: "setup", version: ctx.app.version, directory: ctx.location.directory })
      // Never alter the real Build agent to satisfy the task authority guard.
      yield* ctx.provider.transform((editor) => {
        for (const existing of editor.list()) editor.remove(existing.provider.id)
        editor.add({
          info: {
            ...Provider.Info.empty(providerID),
            name: "HOST FIXTURE ONLY",
            activation: "enabled",
            package: "aisdk:agy-host-fixture",
          },
          models: [
            {
              ...Model.Info.default(providerID, modelID),
              name: "HOST FIXTURE ONLY",
              capabilities: { tools: true, input: ["text"], output: ["text"] },
              cost: [],
              variants: [],
            },
          ],
        })
      })
      yield* ctx.aisdk.hook("sdk", (event) =>
        Effect.sync(() => {
          if (event.package !== "agy-host-fixture") throw new Error("Non-fixture SDK forbidden")
          event.sdk = { languageModel: () => model }
        }),
      )
      yield* ctx.session.hook("model.request", (event) =>
        Effect.sync(() => {
          if (event.model.providerID !== providerID || event.model.id !== modelID)
            throw new Error("Non-fixture model forbidden")
        }),
      )
      yield* registerAgyTask(ctx, {
        localExecution: true,
        binary: process.env.HOST_FIXTURE_ACP,
        permissions: "deny",
        timeoutMs: 15_000,
        modeContract: {
          agent: { name: "process-task-fixture", version: "1" },
          expectedModeID: "fixture-review",
          representation: { type: "config", configID: "process-mode" },
          verification: "Local fake ACP fixture only, never an official AGY mode claim.",
        },
      })
      const tools = yield* ctx.tool.list()
      audit({
        type: "registered",
        directory: ctx.location.directory,
        count: tools.filter((tool) => tool.id === "agy_task").length,
      })
      // Observe the public host's arguments/context without replacing authority
      // services, changing the agent, or calling the executor outside dispatch.
      yield* ctx.tool.transform((editor) => {
        editor.update("agy_task", (tool) => {
          const execute = tool.execute
          tool.execute = (input, call) =>
            Effect.gen(function* () {
              audit({
                type: "invoked",
                keys: Object.keys(input),
                hasCwd: Object.hasOwn(input, "cwd"),
                agent: call.agent,
                sessionID: call.sessionID,
                hasCallIdentity: !!call.id && !!call.messageID,
              })
              return yield* execute(input, call)
            })
        })
      })
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => audit({ type: "disposed", directory: ctx.location.directory })),
      )
    }),
})
