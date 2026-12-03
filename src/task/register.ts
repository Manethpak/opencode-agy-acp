import { Tool } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { requireTaskModeContract } from "../acp/task-modes.js"
import { TASK_ACTION, TASK_PERMISSION_ACTION, type TaskHost } from "./host.js"
import { TaskRunner, taskInput, taskOutput, type TaskOptions } from "./runner.js"

export type { TaskModeContract } from "../acp/task-modes.js"
export type { TaskOptions, TaskInput, TaskOutput } from "./runner.js"

/**
 * Explicit local opt-in registration seam. The default plugin NEVER calls it.
 * No provider, models, native child sessions, or account discovery at setup.
 * Must run in the plugin's Effect scope so disposal stops active workers.
 */
export function registerAgyTask(ctx: TaskHost, options: TaskOptions) {
  return Effect.gen(function* () {
    if (options.localExecution !== true)
      throw new Error("AGY tasks require explicit local-process support")
    if (
      options.permissions !== undefined &&
      options.permissions !== "deny" &&
      options.permissions !== "ask"
    ) {
      throw new Error("Task permission policy must be deny or ask")
    }
    const timeoutMs = options.timeoutMs ?? 120_000
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000) {
      throw new Error("Task timeout must be between 1 and 600000 milliseconds")
    }
    const runner = new TaskRunner(ctx, {
      ...options,
      timeoutMs,
      modeContract: requireTaskModeContract(options.modeContract),
    })
    yield* Effect.addFinalizer(() => Effect.promise(() => runner.close()))
    const permissions = yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (
          (event.action === TASK_ACTION || event.action === TASK_PERMISSION_ACTION) &&
          event.effect === "allow"
        )
          event.effect = "ask"
      }),
    )
    yield* Effect.addFinalizer(() => permissions.dispose)
    const registration = yield* ctx.tool.transform((editor) => {
      editor.add({
        name: "agy_task",
        description:
          "Delegate one standalone task to official AGY in this host session's workspace. AGY owns its loop/tools/settings; it may change files. Requires approval and a live exact model ID/name. Supply every delegated constraint explicitly: parent system instructions/history are NOT inherited. Build only; no Plan/custom agents, child sessions, resume or native subagent UI. Completion is an unverified agent report.",
        input: taskInput,
        output: taskOutput,
        options: { codemode: false, permission: TASK_ACTION },
        execute: (input, call) =>
          Effect.uninterruptibleMask((restore) => {
            const abort = new AbortController()
            let work: ReturnType<TaskRunner["run"]> | undefined
            return restore(
              Effect.scoped(
                Effect.gen(function* () {
                  if (call.cancel) {
                    yield* call.cancel.pipe(
                      Effect.tap(() => Effect.sync(() => abort.abort(new Error("Tool stopped")))),
                      Effect.forkScoped({ startImmediately: true }),
                    )
                  }
                  return yield* Effect.tryPromise({
                    try: async (signal) => {
                      work = runner.run(input, call, AbortSignal.any([signal, abort.signal]))
                      const output = await work
                      return {
                        output,
                        content: JSON.stringify(output),
                        metadata: { status: output.status },
                      }
                    },
                    catch: (error) =>
                      error instanceof Tool.Error
                        ? error
                        : new Tool.Error({
                            message: "AGY delegation was not authorized or could not start.",
                          }),
                  })
                }),
              ),
            ).pipe(
              // Interruption must await the async finally/process reaper, not
              // merely abandon a Promise that still owns a live worker.
              Effect.ensuring(
                Effect.promise(async () => {
                  abort.abort()
                  await work?.catch(() => {})
                }),
              ),
            )
          }),
      })
    })
    yield* Effect.addFinalizer(() => registration.dispose)
    return runner
  })
}
