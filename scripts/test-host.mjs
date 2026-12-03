// Explicit, opt-in macOS host integration test. Never launches AGY.
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  readdir,
  symlink,
  writeFile,
} from "node:fs/promises"
import { homedir, userInfo } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { OpenCode } from "@opencode/client"

const { values } = parseArgs({
  options: { binary: { type: "string" }, "temp-root": { type: "string" } },
  strict: true,
})
assert.equal(
  process.platform,
  "darwin",
  "This harness requires macOS sandbox-exec; no unsandboxed fallback.",
)
assert.ok(
  values.binary && isAbsolute(values.binary),
  "Pass an absolute installed official --binary; no installation is performed.",
)
assert.ok(
  values["temp-root"] && isAbsolute(values["temp-root"]),
  "Pass an approved absolute --temp-root.",
)
const repo = resolve(dirname(new URL(import.meta.url).pathname), "..")
const root = await mkdtemp(join(await realpath(values["temp-root"]), "agy-host-fixtures-"))
const workspace = join(root, "workspace")
const auditPath = join(root, "audit.jsonl")
const fixturePassword = "isolated-host-fixture-only-not-a-user-credential"
const exists = async (path) => {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error.code === "ENOENT") return false
    throw error
  }
}
// Refuse inherited ancestor/system config rather than read or merge it.
for (let directory = root; ; directory = dirname(directory)) {
  for (const name of ["opencode.json", "opencode.jsonc", ".opencode"])
    assert.equal(
      await exists(join(directory, name)),
      false,
      "Unexpected ancestor config: isolation refused.",
    )
  if (dirname(directory) === directory) break
}
for (const path of [
  "/Library/Application Support/opencode",
  "/Library/Managed Preferences/ai.opencode.managed.plist",
  `/Library/Managed Preferences/${userInfo().username}/ai.opencode.managed.plist`,
])
  assert.equal(await exists(path), false, "Managed/system configuration exists: isolation refused.")
for (const name of [
  "home",
  "config/opencode",
  "data",
  "cache",
  "state",
  "tmp",
  "workspace",
  "plugin",
])
  await mkdir(join(root, name), { recursive: true })
await symlink(join(repo, "node_modules"), join(root, "node_modules"))
await copyFile(join(repo, "test/fixtures/host-plugin.mjs"), join(root, "plugin/index.js"))
await writeFile(
  join(root, "plugin/package.json"),
  JSON.stringify({
    name: "agy-isolated-host-fixture",
    type: "module",
    exports: { ".": "./index.js" },
  }),
)
const fixture = await readFile(join(repo, "test/fixtures/task-agent.mjs"), "utf8")
await writeFile(
  join(root, "fake-acp"),
  fixture.replace(
    "#!/usr/bin/env node",
    `#!${process.execPath}
import { appendFileSync } from "node:fs"
appendFileSync(process.env.HOST_FIXTURE_AUDIT, JSON.stringify({ type: "acp.spawn", pid: process.pid, cwd: process.cwd() }) + "\\n")
`,
  ),
  { mode: 0o700 },
)
await writeFile(
  join(root, "config/opencode/opencode.json"),
  JSON.stringify({
    model: "host-fixture/fixture",
    update: "disable",
    snapshots: false,
    warming: false,
    policies: [
      { action: "provider.use", resource: "*", effect: "deny" },
      { action: "provider.use", resource: "host-fixture", effect: "allow" },
    ],
    plugins: [join(root, "plugin")],
  }),
)
const env = {
  HOME: join(root, "home"),
  XDG_CONFIG_HOME: join(root, "config"),
  XDG_DATA_HOME: join(root, "data"),
  XDG_CACHE_HOME: join(root, "cache"),
  XDG_STATE_HOME: join(root, "state"),
  TMPDIR: join(root, "tmp"),
  PATH: `/usr/bin:/bin:${dirname(process.execPath)}`,
  OPENCODE_PASSWORD: fixturePassword,
  HOST_FIXTURE_TASK_ENTRY: pathToFileURL(join(repo, "dist/src/task/register.js")).href,
  HOST_FIXTURE_ACP: join(root, "fake-acp"),
  HOST_FIXTURE_AUDIT: auditPath,
}
const quote = (value) => JSON.stringify(value)
const profile = `(version 1) (allow default)
  (deny network*)
  (allow network-bind network-inbound (local ip "localhost:*"))
  (allow network-outbound (remote ip "localhost:*"))
  (deny file-read* file-write* (subpath ${quote(homedir())}))
  (allow file-read-metadata (literal ${quote(homedir())}) (literal ${quote(dirname(repo))}) (literal ${quote(repo)}))
  (allow file-read* (literal ${quote(values.binary)}) (literal ${quote(process.execPath)}) (literal ${quote(repo)}) (literal ${quote(join(repo, "package.json"))}) (subpath ${quote(join(repo, "node_modules"))}) (subpath ${quote(join(repo, "dist"))}))
  (deny file-read* (subpath "/Library/Application Support/opencode") (subpath "/Library/Managed Preferences"))`
await writeFile(join(root, "isolation.sb"), profile)
const prefix = ["-f", join(root, "isolation.sb"), values.binary]
const cli = (args) =>
  spawnSync("/usr/bin/sandbox-exec", [...prefix, ...args], {
    env,
    cwd: workspace,
    encoding: "utf8",
    timeout: 10_000,
  })
const version = cli(["--version"])
assert.equal(version.status, 0, "Isolated CLI version check failed.")
assert.match(
  version.stdout,
  /\bv2\.4\.3\b/,
  "This test is pinned to the installed public 2.4.3 contract.",
)
const paths = cli(["debug", "paths"])
assert.equal(paths.status, 0)
for (const line of paths.stdout.trim().split("\n"))
  assert.ok(
    line
      .trim()
      .split(/\s+/)
      .slice(1)
      .join(" ")
      .startsWith(root + "/"),
    "A host path escaped isolation.",
  )
const host = spawn(
  "/usr/bin/sandbox-exec",
  [...prefix, "serve", "--hostname", "127.0.0.1", "--port", "0"],
  { env, cwd: workspace, stdio: ["ignore", "pipe", "pipe"] },
)
const hostClosed = new Promise((resolve) => host.once("close", resolve))
const ready = Promise.withResolvers()
let startupLine = ""
// Do not retain or print bootstrap password lines, stderr, or raw host logs.
host.stdout.on("data", (chunk) => {
  for (const character of chunk.toString()) {
    if (character === "\n") {
      const match = startupLine.match(/^server listening on (http:\/\/127\.0\.0\.1:\d+)$/)
      if (match) ready.resolve(match[1])
      startupLine = ""
    } else if (startupLine.length < 512) startupLine += character
  }
})
host.stderr.resume()
host.on("error", ready.reject)
host.on("close", () => ready.reject(new Error("Isolated host exited before readiness.")))
const overall = AbortSignal.timeout(120_000)
const eventsAbort = new AbortController()
let events
let client
const results = []
const sessions = new Map()
const bounded = async (promise, ms = 20_000) => {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Fixture deadline exceeded.")), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
const audit = async () =>
  (await exists(auditPath))
    ? (await readFile(auditPath, "utf8"))
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
const absent = (pid) => {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    if (error.code === "ESRCH") return true
    throw error
  }
}
try {
  const baseUrl = await bounded(ready.promise, 15_000)
  client = OpenCode.make({
    baseUrl,
    headers: {
      authorization: `Basic ${Buffer.from("opencode:" + fixturePassword).toString("base64")}`,
    },
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        signal: AbortSignal.any(
          [overall, init?.signal, AbortSignal.timeout(25_000)].filter(Boolean),
        ),
      }),
  })
  const info = await client.server.info()
  assert.equal(info.version, "2.4.3")
  assert.equal(info.pid, host.pid, "Never connect to a shared/other host.")
  assert.ok(info.paths.tmp.startsWith(root + "/"))
  await client.config.get({ location: { directory: workspace } })
  events = (async () => {
    for await (const event of client.event.subscribe({}, { signal: eventsAbort.signal })) {
      const test = sessions.get(event.data?.sessionID)
      if (!test) continue
      // Negative authority/schema cases must never reach admission approval.
      // Reject any unexpected request rather than grant fixture-only authority.
      if (event.type === "permission.asked") {
        test.asked.push(event.data.action)
        await client.permission.reply({
          sessionID: event.data.sessionID,
          requestID: event.data.id,
          decision: "reject",
          message: "Unexpected fixture permission request.",
        })
      }
      if (event.type === "session.tool.progress") {
        test.progress++
      }
    }
  })()
  events.catch(() => {})
  let unsupportedNativeRules
  for (const scenario of ["default-context", "plan", "session-overrides", "extra-cwd"]) {
    const cwd = workspace
    const session = await client.session.create({
      location: { directory: cwd },
      agent: scenario === "plan" ? "plan" : "build",
      model: { providerID: "host-fixture", id: "fixture" },
      ...(scenario === "session-overrides"
        ? { permissions: [{ action: "edit", resource: "*", effect: "deny" }] }
        : {}),
    })
    const observed = { scenario, asked: [], progress: 0 }
    sessions.set(session.id, observed)
    const before = (await audit()).length
    await client.session.prompt({ sessionID: session.id, text: `HOST_FIXTURE:${scenario}` })
    await client.experimental.session.wait(
      { sessionID: session.id },
      { signal: AbortSignal.timeout(20_000) },
    )
    const context = await client.session.context({ sessionID: session.id })
    const tool = context
      .flatMap((message) => message.content ?? [])
      .find((part) => part.type === "tool" && part.name === "agy_task")
    assert.ok(tool, `${scenario}: host never dispatched the custom tool`)
    let output
    if (tool.state.status === "completed") {
      output = JSON.parse(tool.state.content.find((part) => part.type === "text").text)
      assert.equal(tool.state.metadata.status, output.status)
    }
    const records = (await audit()).slice(before)
    const children = records.filter((record) => record.type === "acp.spawn")
    assert.equal(children.length, 0, "Authority/schema rejection must not spawn ACP.")
    assert.equal(observed.asked.length, 0)
    assert.equal(observed.progress, 0)
    assert.equal(output?.code, "unsupported_context")
    assert.equal(output.status, "blocked")
    assert.equal(output.sideEffectsPossible, false)
    const invoked = records.filter((record) => record.type === "invoked")
    assert.equal(invoked.length, 1)
    assert.equal(invoked[0].sessionID, session.id)
    assert.equal(invoked[0].agent, scenario === "plan" ? "plan" : "build")
    assert.equal(invoked[0].hasCallIdentity, true)
    if (scenario === "extra-cwd") assert.equal(invoked[0].hasCwd, false)
    if (scenario === "default-context") {
      const build = await client.agent.get({ agentID: "build", location: { directory: cwd } })
      unsupportedNativeRules = build.data.permissions.filter(
        (rule) =>
          rule.action === "browser" || (rule.action === "skill" && rule.resource === "browser"),
      )
      assert.deepEqual(
        unsupportedNativeRules,
        [
          { action: "browser", resource: "*", effect: "deny" },
          { action: "skill", resource: "browser", effect: "deny" },
        ],
        "If the host baseline changes, review supported context rather than silently extend these tests.",
      )
    }
    results.push({
      scenario,
      toolState: tool.state.status,
      status: output?.status,
      code: output?.code,
      asked: observed.asked,
      progress: observed.progress,
      childProcesses: children.length,
      workerStarted: false,
      executorHasCwd: invoked[0].hasCwd,
    })
  }
  const records = await audit()
  assert.ok(
    records.filter((record) => record.type === "registered").every((record) => record.count === 1),
  )
  assert.ok(
    records
      .filter((record) => record.type === "model.stream" && !record.auxiliary)
      .every((record) => record.toolOffered),
  )
  console.log(
    JSON.stringify(
      {
        hostVersion: info.version,
        actualPublicHTTPHost: true,
        outcome: "negative-host-tests-passed; positive-execution-blocked",
        unsupportedNativeRules,
        scenariosPassed: results.length,
        fakeModelStreams: records.filter((record) => record.type === "model.stream").length,
        primaryFixtureStreams: records.filter(
          (record) => record.type === "model.stream" && !record.auxiliary,
        ).length,
        auxiliaryFixtureStreams: records.filter(
          (record) => record.type === "model.stream" && record.auxiliary,
        ).length,
        results,
      },
      null,
      2,
    ),
  )
} catch (error) {
  // All inputs are fixtures, but don't dump arbitrary bootstrap/log data.
  console.error(`Host fixture test failed: ${error.message}`)
  console.error(JSON.stringify({ completedScenarios: results, root }))
  process.exitCode = 1
} finally {
  eventsAbort.abort()
  host.kill("SIGTERM")
  const kill = setTimeout(() => host.kill("SIGKILL"), 2_000)
  await hostClosed
  clearTimeout(kill)
  await bounded(
    events?.catch(() => {}),
    2_000,
  ).catch(() => {})
  const fixtureChildren = (await audit()).filter((record) => record.type === "acp.spawn")
  // Zero workers are expected. Never kill an unauthenticated/reused PID.
  assert.ok(
    fixtureChildren.every((record) => absent(record.pid)),
    "Unexpected fixture child remains; inspect ownership before cleanup.",
  )
  assert.ok(absent(host.pid), "Owned host PID still exists")
  console.log(
    JSON.stringify({
      ownedHostReaped: true,
      fixtureChildrenReaped: fixtureChildren.every((record) => absent(record.pid)),
      registrationsDisposed: (await audit()).filter((record) => record.type === "disposed").length,
      workspaceEntries: await readdir(workspace),
      root,
    }),
  )
}
