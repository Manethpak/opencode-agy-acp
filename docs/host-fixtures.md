# Isolated actual-host fixture evidence

## Outcome (2026-12-03)

The installed official **OpenCode CLI/server 2.4.3** ran as an isolated foreground
HTTP host. Public model-driven custom-tool dispatch verified registration and
**four negative cases**. Positive execution is **blocked**, not verified: native
Build has browser restrictions the delegated worker cannot silently inherit.
No AGY process/account generation ran. The **2/2 Hydrogen allowance remains
exhausted**. The user reports the lead-arranged independent Luna review completed
and was accepted with **no findings**, independently passing **131/131 tests**,
TypeScript, build and formatting. This reviews the fixture slice, not positive
delegation or account activation.

Post-change local checks passed: **131/131 tests**, TypeScript and build
(`npm run check`), plus `npm run format:check`. Five added regressions cover the
exact question-rule baseline, the native browser denies and other added rules.

## Commands and isolation

Existing dependencies/build, official CLI 2.4.3 and macOS `sandbox-exec` are
required. There is no installation, private Core import, shared-service discovery
or unsandboxed fallback. The optional harness is not run by `npm run check`.

```sh
npm run build
node scripts/test-host.mjs --binary "$(command -v opencode)" --temp-root "$TMPDIR/opencode"
npm run check
npm run format:check
```

Recorded binary: `/Users/maneth/.opencode/bin/opencode`. Recorded temporary root:
`/private/var/folders/ch/61k1rc554nd5bjwf82f6g2cr0000gn/T/opencode`.
All config, data, state, cache, logs, HOME, TMPDIR and workspace paths were under
a new harness-owned child directory. CLI `debug paths` verified these before
startup. The constructed environment carries no inherited provider credentials.
Ancestor/system/managed config paths were checked for existence only; the harness
refuses to run if present. Filesystem rules block the real home except necessary
executable, dependency and build-code reads, and block system/managed config.
Network rules allow only loopback; external catalog fetches cannot succeed.

The harness owns exactly `opencode serve --hostname 127.0.0.1 --port 0`; public
`server.info` version/PID matched that child. No service settings, user config,
login, credentials or account APIs were touched. Documented `OPENCODE_PASSWORD`
uses a harness-created fixed fixture literal with public HTTP Basic auth, never
a value read from the user's credential/config files. Retained harness output
does not replay bootstrap password lines or stderr. An initial exploratory
unauthenticated request failed with `Authentication required`; its server was
stopped.

A local package-exported plugin registers a clearly labeled, in-process fake
`LanguageModelV3` provider and the real `registerAgyTask`. Policies, registry and
model/SDK hooks refuse external provider routes. The real Build agent is **not
transformed**. A public tool transform observes actual arguments and call
identity, then calls the executor unchanged. No mock host services are supplied.
A disposable fake ACP executable is the only configured task binary; it never
starts in these negative cases. All responses are fixtures.

`@opencode/sdk` is not installed here; the official CLI is the actual host used.
Public `Host.resolve` helped diagnose entrypoint resolution but was **not counted
as dispatch evidence**.

## Final run results

Four fresh host sessions, one invocation each:

1. **Default native Build:** `blocked/unsupported_context` before admission.
2. **Native Plan:** actual call agent `plan`; blocked before admission.
3. **Session permission overrides:** public session-create restriction; blocked.
4. **Extra model-supplied cwd:** emitted `cwd: "/not-authorized"`. This host
   strips the unknown key against the advertised schema **before** executor
   dispatch. Observer sees only `task`, `constraints`, `model`; native context
   then blocks. This is **not** a host invalid-argument error. Direct raw runner
   input rejection remains covered separately by unit tests.

Observed executor session/agent matched the host session, with actual message
and tool-call IDs. Tool registration count was one and primary requests offered
`agy_task`. No identities were supplied by the fixture model.

- **4 tool calls**, all structured blocked results.
- **8 primary fake streams** (call/continuation) and **4 auxiliary fake streams**.
  Auxiliary responses were text-only; they never requested a tool.
- **0 permission prompts, progress events, ACP processes, ACP prompts or model
  selections**. These are early-rejection counts, **not** permission/cancel proof.
- Public transcript tool state is `completed` because the executor returned
  normally; text JSON and metadata report `status: "blocked"`. Consumers must
  inspect the domain result, not equate host tool success or a later fixture
  assistant reply with delegated success.
- One scoped plugin disposal observed. Host `close` awaited; post-close PID
  check returned `ESRCH`. Workspace had zero entries. No fixture workers existed
  to reap. All exploratory hosts were stopped; final process check found no
  verification-owned processes running.

## Bounded fix and exact remaining blocker

Public generic `Agent.Info.default("build")` omits the built-in 2.4.3 Build's
trailing `{ action: "question", resource: "*", effect: "allow" }`.
That rule is redundant with the existing wildcard allow. `src/task/host.ts` now
accepts **only that exact suffix** alongside the exact existing baseline.
Regressions keep other added rules/resources/restrictions blocked.

The actual standalone host also appends substantive restrictions:

```json
[
  { "action": "browser", "resource": "*", "effect": "deny" },
  { "action": "skill", "resource": "browser", "effect": "deny" }
]
```

These remain a hard authority rejection. A regression reproduces this exact
native rule set and requires zero assertions/worker starts. No denies were
removed or ignored and no guard was relaxed to force a passing fixture.

**Missing prerequisite:** a genuinely supported public host Build context
without those unsupported restrictions, or a separately agreed bounded design
that enforces their semantics in the delegated worker. Calling this default
Build, transforming away the denies or adding a verification string is not
sufficient. No such design change is authorized by these fixture tests.

The subsequent [bounded authority research](host-authority.md) traces the
denies to the desktop-browser attachment gate and distinguishes their
action-specific semantics from this project's conservative delegation contract.
No supported eligible stock Build context or proven AGY enforcement equivalent
was established; positive execution remains **no-go**, with no guard changes.

Actual-host successful ACP startup/selection, admission approval/rejection,
ACP allow-once/rejection/default denial, progress, cancel propagation and
active-worker disposal/reaping remain **untested**. They retain local mock-host/
process regression evidence only. No browser/terminal permission UI was tested.
Normal activation, actual-host + real-account work and further account prompts
remain separately gated.

### Setup caveats

- Configured plugin paths require directories, not loose `.mjs` files. The
  retained fixture package exports `index.js`.
- Sandbox package resolution required reading the repository directory entry
  as well as dependency/build trees; before that narrow adjustment the host
  reported `Cannot find package 'zod' ... dist/src/task/runner.js`. No dependency
  was added or changed.
- When the plugin was unavailable, dispatch failed with
  `provider.no-route: Model unavailable: host-fixture/fixture`, with no fallback.
- An idle event stream is not an immediate readiness barrier. The harness
  subscribes before sessions and checks actual invocation/results instead.

## Public references

- [Standalone CLI and authentication](https://opencode.ai/docs/cli/web/#standalone),
  [paths](https://opencode.ai/docs/cli/#paths),
  [configuration discovery](https://opencode.ai/docs/config/#locations).
- [Plugin loading](https://opencode.ai/docs/build/plugins/#load),
  [tools](https://opencode.ai/docs/build/plugins/server/#tools),
  [permissions](https://opencode.ai/docs/build/plugins/server/#permissions).
- [Public client](https://opencode.ai/docs/build/client/) and
  [public embedded SDK](https://opencode.ai/docs/build/sdk/effect/).
- Installed `@opencode/client@2.4.3`: `server.info`, `config.get`,
  `session.create/prompt/context`, `experimental.session.wait`, `agent.get`,
  `event.subscribe`. Credential/integration APIs were never called.
