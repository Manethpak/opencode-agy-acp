import assert from "node:assert/strict"
import { Agent, Tool } from "@opencode/plugin/effect"
import type { ToolEditor } from "@opencode/plugin/effect/tool"
import { Effect } from "effect"
import type { taskInput, taskOutput, TaskInput } from "../../src/task/runner.js"
import { mockHost } from "./mock-host.js"

/** Public tool-contract double, not a real host or native subagent. */
export function taskHost() {
  const host = mockHost()
  let definition: Tool.Info<typeof taskInput, typeof taskOutput> | undefined
  let disposals = 0
  const directories = new Map<string, string>()
  const progress: Tool.Metadata[] = []
  const ctx = {
    ...host.ctx,
    session: {
      ...host.ctx.session,
      get: (params: Parameters<typeof host.ctx.session.get>[0]) =>
        host.ctx.session.get(params).pipe(
          Effect.map((session) => ({
            ...session,
            location: {
              ...session.location,
              directory: (directories.get(params.sessionID) ??
                session.location.directory) as typeof session.location.directory,
            },
          })),
        ),
    },
    tool: {
      ...host.ctx.tool,
      transform: (callback: (editor: ToolEditor) => void) =>
        Effect.sync(() => {
          callback({
            add: (tool) => {
              definition = tool as unknown as typeof definition
            },
          } as ToolEditor)
          return {
            dispose: Effect.sync(() => {
              disposals++
            }),
          }
        }),
    },
  }
  const call = (overrides: Partial<Tool.Context> = {}): Tool.Context => ({
    sessionID: "host-a" as Tool.Context["sessionID"],
    agent: Agent.ID.make("build"),
    messageID: "host-message" as Tool.Context["messageID"],
    id: Tool.CallID.make("host-call"),
    progress: (update) =>
      Effect.sync(() => {
        progress.push(update)
      }),
    tool: {
      call: () =>
        Effect.fail(new Tool.Error({ message: "Host tools must not be executed by this bridge" })),
    },
    ...overrides,
  })
  return {
    ...host,
    ctx,
    call,
    progress,
    directories,
    get definition() {
      assert.ok(definition)
      return definition
    },
    get disposals() {
      return disposals
    },
    async invoke(input: TaskInput, overrides: Partial<Tool.Context> = {}, signal?: AbortSignal) {
      assert.ok(definition)
      const result = await Effect.runPromise(
        definition.execute(input, call(overrides)),
        signal ? { signal } : {},
      )
      assert.ok(result.output)
      assert.deepEqual(JSON.parse(result.content as string), result.output)
      return result.output
    },
  }
}
