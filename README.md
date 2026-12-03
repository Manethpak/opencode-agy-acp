# opencode-antigravity-acp

An **experimental, default-inert task-delegation plugin** for OpenCode V2.
The approved direction is `agy_task`: a separate primary OpenCode model delegates
one standalone task to the unmodified official `agy acp` runtime. AGY owns the
worker's agent loop, tools, authentication and settings. This is not a model
provider or a raw-model proxy.

This starts from the research in
[OpenCode #65419](https://github.com/anomalyco/opencode/issues/65419).
It is an independent experiment, not an approved upstream implementation or an
official Google/OpenCode integration.

## What works now

- An explicit public-plugin `registerAgyTask` seam, exported at
  `opencode-antigravity-acp/task`, with a regular `agy_task` tool.
- One fresh process/session per task, host-derived workspace and tool identity,
  exact live model selection, fixed verified config/legacy modes, bounded
  progress/output, cancellation, default-deny ACP permissions and cleanup.
- Public tool-contract, real ACP SDK fake-agent and disposable fake-process tests.
- No native OpenCode child-session UI, background subagent, or inherited parent
  system-prompt semantics are claimed.

See [task-tool contract, explicit opt-in and verification gates](docs/task-tool.md).
Two separately authorized benign tasks have now completed against official AGY
through the task runner and a disposable public-contract test host. This is not
real OpenCode account activation or UI verification. A later isolated actual-host
fixture check exercised registration/dispatch and negative guards; positive
execution remains blocked by native browser restrictions. See
[actual-host fixture evidence](docs/host-fixtures.md).

### Preserved provider experiment (disabled)

The earlier model-provider feasibility work is retained, not activated:

- An ACP client using the current fluent `@agentclientprotocol/sdk` API.
- `initialize`, `session/new`, sequential text prompts, ordered session updates.
- Permission requests denied by default; an explicit host-policy callback seam.
- `session/cancel`, cancellation deadlines, disconnect handling, process cleanup.
- A connectivity probe that launches exactly `agy acp`, without a shell.
- A typed, tested public OpenCode provider/SDK registration seam.
- An executable `LanguageModelV3` stream adapter behind an internal, opt-in
  mock-host/integration seam, with live ACP model-config selection.
- One-use OpenCode request routing, exact transcript continuity checks,
  provider-executed tool events, and once-only host permission decisions.
- TypeScript checks, automated fake-agent tests, and a build.

**What does not work yet:** selecting Antigravity in OpenCode's model picker.
The default plugin only logs that the scaffold loaded; it does not launch AGY,
register `agy_task`, or register any models. The old adapter, ACP configuration discovery, permission bridge,
and session routing are exercised only by fake-agent/mock-host tests, not enabled
by the package entrypoint. A later user-authorized official-runtime metadata
inspection reached session creation but found a missing required capability;
no real model prompts or real OpenCode session have been tested.

See [Milestone 1 evidence and remaining gates](docs/milestone-1.md). Unsupported
Plan/custom agents, auxiliary generation, attachments, context divergence and
recovery fail explicitly rather than silently bypassing host constraints.
The old provider harness also requires a caller-attested ACP mode contract bound to
an exact agent name/version and expected mode ID. Discovery and user turns both
validate that contract; invalid initial mode/config state cannot publish models
or reach prompting. The new task path independently accepts verified fixed
`configOptions` modes without relaxing that old provider guard. This repository
ships only fake-agent fixture contracts, **no reusable real AGY task/provider
activation contract**. The separately approved two-task check used a temporary
version-bound task contract for documented baseline semantics, with permission
overrides explicitly uninspected; it did not relax the provider guard.

## Development

Use Node.js 24+ and npm. This scaffold targets **OpenCode / `@opencode/plugin`
2.4.3**, **Effect 4.1.0**, and **ACP SDK 2.12.0**. Versions are pinned to the
SDKs checked during setup, not assumed compatible with all OpenCode V2 releases.

```sh
npm ci
npm run check
npm run format:check
```

Tests use a fake agent over real SDK JSON-RPC message streams. They do not
require `agy`, network access, credentials, or paid model calls. Dependencies
must already be installed.

OpenCode supplies `@opencode/plugin` and `effect` at plugin runtime. Keep them
as matching peer/dev dependencies, and never bundle another Effect runtime.

## Probe the official CLI

First install Antigravity CLI from [Google's documentation](https://antigravity.google/docs/install/),
confirm `agy acp --help` works, and sign in interactively with `agy` or
`agy acp --login`. This repository does not install AGY or handle login tokens.

Use a disposable workspace:

```sh
npm run probe -- --cwd /absolute/path/to/disposable-workspace
```

This initializes ACP, creates one session, prints the returned initialization
and session metadata, and exits. It does **not** send a prompt.

To explicitly send a prompt, potentially consuming plan credits:

```sh
npm run probe -- --cwd /absolute/path/to/disposable-workspace --prompt "Reply with hello. Do not use tools."
```

- Add `--binary /absolute/path/to/agy` if AGY is not on your PATH.
- Ctrl+C sends ACP cancellation, with a deadline for an unresponsive agent.
- Incoming permission requests are denied. **This is not an OS sandbox**:
  AGY's existing permissions, automatic approvals, and supported settings still
  apply. Do not assume the probe can prevent every agent-side operation.
- The probe prints account/session metadata and replies. Review and redact
  output before sharing it; do not commit account dumps or credentials.

## Loading the scaffold

Build it, then add its absolute directory to your existing OpenCode config,
preserving your other plugins/settings:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-antigravity-acp"],
}
```

This currently verifies only that the safe entrypoint can be loaded; it does
not enable a task tool or Antigravity provider. No config is changed by the development
scripts.

## Bounded milestones

### Active — Standalone task tool (bounded runtime proof; real host unverified)

The first slice is the regular `agy_task` tool, not a model picker entry:
fresh worker per task, explicit constraints, actual model discovery/selection,
fixed verified mode, host-authorized delegation and once-only ACP permissions,
bounded results/progress, cancellation and resource cleanup.

The local slice passed independent Luna review and was accepted. A separately
approved official-runtime check completed two benign text-only tasks using the
exact live `Gemini 4 Hydrogen` option through the runner and a test-host double;
that two-task allowance is exhausted. Separately approved isolated fake-only host
testing verified four negative cases, not successful worker/permission/progress/
cancellation integration; there is no normal activation clearance. No rule-file
bridge, replacement AGY toolset, resume/follow-up or full provider platform is
part of this milestone.

The following numbered milestones describe the preserved historical provider
experiment, not the active implementation direction.

### 0 — Repository foundation (implemented)

ACP client/process lifecycle, permission-denying probe, public provider hook
seam, tests, and the architecture/constraints recorded below.

### 1 — External-provider feasibility (implementation slice; integration unproven)

Finish only when all of these pass against the official runtime and a real
OpenCode host, using public APIs:

- Discover an actual account model and expose it in the picker.
- Route one OpenCode session to one live ACP session.
- Stream one turn through a `LanguageModelV3` adapter.
- Display AGY's own tool activity without executing those tools again in OpenCode.
- Bridge a permission request through OpenCode, including rejection.
- Stop a running turn cleanly from OpenCode.
- Explicitly gate unsupported Plan/custom-agent modes and auxiliary requests.

If this needs private Core services, stop and document the exact missing API
before considering an upstream change or a fork.

The internal `src/provider/runtime.ts` seam implements the bounded protocol
slice but is **not** an enablement option or a completion claim. Real host/AGY
verification, including whether AGY advertises the system-instruction append
capability the adapter requires, is still an activation gate.

### 2 — Hardening (not part of the initial scaffold)

Verified effort variants, account switching, scoped catalog caching, lifecycle
limits, capability-gated resume, forks/moves, rich diffs, usage, attachments,
and independent title/compaction/generation behavior.

## Design and safety

- [Architecture and public-API feasibility](docs/architecture.md)
- [Research, sources, and version caveats](docs/research.md)
- [Task tool contract and evidence](docs/task-tool.md)
- [Security boundaries and dependency caveats](SECURITY.md)
- [Agent/contributor instructions](AGENTS.md)

The package is deliberately private and unlicensed for publication until its
owner chooses a license and a release scope. No GitHub repository, remote, or
publication is created by these scripts.
