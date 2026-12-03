import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import test from "node:test"
import { spawnAntigravity } from "../src/acp/process.js"

test("reports a missing CLI without hanging or launching a shell", async () => {
  await assert.rejects(
    spawnAntigravity({ cwd: resolve("."), binary: resolve("does-not-exist-agy") }),
    /Install the official Antigravity CLI/,
  )
})

test("validates the workspace before spawning the CLI", async () => {
  await assert.rejects(spawnAntigravity({ cwd: "relative" }), /absolute path/)
})

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "opencode-antigravity-test-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const binary = join(directory, "fake-agy")
  await writeFile(binary, await readFile(new URL("./fixtures/agent.mjs", import.meta.url)), {
    mode: 0o700,
  })
  const session = await spawnAntigravity({ cwd: directory, binary })
  t.after(() => session.close())
  return session
}

test(
  "launches exactly agy acp, reads NDJSON, drains stderr, and reaps the child",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const session = await fixture(t)
    const text: string[] = []
    await session.prompt("hello", {
      onUpdate(update) {
        if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
          text.push(update.content.text)
        }
      },
    })
    assert.deepEqual(text, ["hello from the fake process"])
    assert.deepEqual(session.session._meta?.args, ["acp"])
    const pid = session.session._meta?.pid
    assert.equal(typeof pid, "number")
    await session.close()
    assert.throws(() => process.kill(pid as number, 0), { code: "ESRCH" })
    await session.close()
  },
)

test(
  "cancels a real subprocess turn through ACP before disposing it",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const session = await fixture(t)
    const started = Promise.withResolvers<void>()
    const abort = new AbortController()
    const prompt = session.prompt("wait", {
      signal: abort.signal,
      onUpdate: () => started.resolve(),
    })
    const failure = assert.rejects(prompt, /User stopped/)
    await started.promise
    abort.abort(new Error("User stopped"))
    await failure
  },
)
