import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { Effect } from "effect"
import { registerAgyTask, type TaskModeContract } from "../src/task/register.js"
import { taskHost } from "./helpers/task-host.js"

const contract: TaskModeContract = {
  agent: { name: "process-task-fixture", version: "1" },
  representation: { type: "config", configID: "process-mode" },
  expectedModeID: "fixture-review",
  verification: "Local process fixture only, not an AGY permission guarantee.",
}
async function fixture(t: test.TestContext, behavior = "") {
  const directory = await mkdtemp(join(tmpdir(), "opencode-agy-task-test-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const binary = join(directory, "fake-task-agent")
  await writeFile(binary, await readFile(new URL("./fixtures/task-agent.mjs", import.meta.url)), {
    mode: 0o700,
  })
  await writeFile(join(directory, "fixture.behavior"), behavior)
  return { directory, binary }
}
for (const [name, task, expected, behavior] of [
  ["normal final result", "A local fixture task", "completed", ""],
  ["unexpected process exit", "TASK_FIXTURE_CRASH", "failed", ""],
  ["startup failure", "Unused task", "failed", "startup-fail"],
  ["raw stdout byte limit", "TASK_FIXTURE_FLOOD", "output_limit", ""],
  ["cooperative cancellation", "TASK_FIXTURE_WAIT", "cancelled", ""],
  ["ignored cancellation and SIGTERM", "TASK_FIXTURE_IGNORE_CANCEL", "cancelled", ""],
] as const) {
  test(
    `task subprocess: ${name}, guaranteed direct-child reaping`,
    { skip: process.platform === "win32" },
    async (t) => {
      const { directory, binary } = await fixture(t, behavior)
      const host = taskHost()
      host.state.directory = directory
      const started = Promise.withResolvers<void>()
      const waits = expected === "cancelled"
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* registerAgyTask(host.ctx, {
              localExecution: true,
              modeContract: contract,
              binary,
            })
            yield* Effect.promise(async () => {
              const result = await host.invoke(
                {
                  task,
                  constraints: ["Local process fixture only."],
                  model: { id: "process-two" },
                },
                {
                  ...(waits ? { cancel: Effect.promise(() => started.promise) } : {}),
                  progress: (value) =>
                    Effect.sync(() => {
                      if (value.agyTask?.text.includes("Started")) started.resolve()
                    }),
                },
              )
              assert.equal(result.status, expected)
              const pid = Number(await readFile(join(directory, "fixture.pid"), "utf8"))
              assert.ok(Number.isSafeInteger(pid) && pid > 0)
              assert.throws(() => process.kill(pid, 0), { code: "ESRCH" })
            })
          }),
        ),
      )
    },
  )
}
