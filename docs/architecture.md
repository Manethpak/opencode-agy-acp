# Architecture

## Goal

**Approved pivot (2026-12-03):** a public-plugin `agy_task` tool. A separate
primary OpenCode model delegates one standalone request to a fresh official
`agy acp` process/session. AGY executes its own task loop/tools. There is no
`LanguageModelV3` dispatch in this path, model picker inventory, native child
session, persistent follow-up or automatic parent instruction inheritance.

Task instructions and explicitly supplied constraints are user-level worker
requests, not substitutes for OpenCode system prompts. This removes the need
for provider-style system append for delegation; it does not fix or weaken the
old provider's missing instruction capability. See [task-tool.md](task-tool.md)
for the executable seam and exact boundaries.

The earlier provider work below remains **preserved and disabled**. It is not an
OpenAI-compatible endpoint, a token-extraction mechanism, or a replacement for
AGY's internal agent loop.

The OpenCode-facing `LanguageModelV3` interface is a representation adapter.
Its existence must not turn AGY into a raw inference backend for an external
tool loop. AGY executes its own tools; OpenCode displays their results.

## Repository layout

- `src/task/register.ts`: explicit public Effect tool registration, scoped
  disposal and cooperative stop/interruption handling.
- `src/task/runner.ts`: standalone task validation, fresh worker, actual model
  selection, bounded progress/result and default-deny task permission policy.
- `src/task/host.ts`: host-derived authority checks and sourced permission assertions.
- `src/acp/task-modes.ts`: separate task fixed-mode contracts, including explicit
  config selector IDs and runtime/version validation.
- `src/acp/session.ts`: transport-independent ACP client and one conversation.
- `src/acp/process.ts`: official `agy acp` process owner and shutdown handling.
- `src/acp/modes.ts`: explicit runtime/version-bound fixed-mode contract and
  fail-closed initial mode validation.
- `src/provider/register.ts`: typed public provider/SDK registration seam.
- `src/provider/runtime.ts`: internal explicit-registration harness, never
  invoked by the package entrypoint.
- `src/provider/adapter.ts`: streaming adapter, bounded live conversation map,
  exact semantic transcript checks and terminal-failure handling.
- `src/provider/routing.ts`: one-use routing tickets from public session hooks.
- `src/provider/catalog.ts`: stable ACP model-selector discovery/selection.
- `src/provider/events.ts`: ordered text/reasoning and AGY-executed tool events.
- `src/provider/permissions.ts`: once-only host assertions and conservative
  permission evaluation policy.
- `src/index.ts`: intentionally inert plugin entrypoint; no provider enabled yet.
- `scripts/probe.ts`: metadata-only by default; text prompting is explicit.
- `test/`: fake-agent protocol and public-hook seam tests.

## Preserved provider boundaries (not the task-tool contract)

The ACP layer knows nothing about OpenCode. It initializes with no filesystem
or terminal capabilities, opens one session, accepts only one active prompt,
routes updates by session ID, and never authenticates on the host's behalf.
It denies permission requests unless its caller explicitly supplies a policy
callback; callback failure, cancellation, or an unknown option becomes denial.

Prompt cancellation sends `session/cancel`. A deadline closes the connection
if the agent ignores it. The subprocess owner shuts down with SIGTERM and
escalates to SIGKILL if necessary. Callers must always close the process in a
`finally` block. An ACP-session close alone does not own a process.

Conversation state is in memory only. A disconnected conversation is not
silently replaced, retried, or replayed: replay could duplicate edits.

The adapter starts only from a fresh, text-only OpenCode transcript. Later turns
must match the full previous semantic transcript (including system instructions,
reasoning and tool results) plus exactly one new user message. Only that verified
new message is sent to the existing ACP conversation. Metadata/cache hints and
adjacent text-fragment boundaries are ignored, not content. Unexpected history,
compaction, restarts, moves, model changes and failed/interrupted turns require
explicit recovery instead of creating a replacement conversation.

Host system instructions are sent in `session/new.systemPrompt` append mode,
and only if the initialized agent advertises
`agentCapabilities.sessionCapabilities.systemPrompt`. Missing support is a hard
failure before session creation; system text is never silently dropped or
smuggled into an ordinary user prompt. An explicitly authorized metadata-only
check of official AGY **1.5.22** on 2026-12-02 found that this capability was **not
advertised**. Prompt testing stopped at that gate; no unsupported system-prompt
field or fallback user-prompt injection was attempted.

The internal provider harness requires an explicit `AcpModeContract`: exact
agent name/version, expected legacy ACP mode ID, and a written verification of
that runtime's mode semantics. The string is a caller attestation, not automatic
proof of safe behavior; no real AGY contract is provided. The implementation
compares `initialize.agentInfo` and `session/new.modes.currentModeId` with that
contract. It requires nonempty, unique `availableModes` IDs including the current
mode exactly once. Missing/null/malformed state, an unlisted current mode,
duplicate IDs and a different current mode fail before any user prompt or host
permission assertion. Display names never authorize a mode. A listed but
unselected alternative is not enabled by this contract.

M1 supports only this fixed legacy `modes` representation. Advertised
`category: "mode"` config options are rejected, initially, on model-selection
responses and on updates, rather than assumed equivalent to legacy mode IDs.
Every `current_mode_update`, even a same-ID notification, closes a guarded
connection, including while idle. Relevant notifications before `session/new`
returns are retained and cause initial verification to fail, not silently
dropped. The adapter rechecks initial state and current configuration before
prompting; ACP connection closure prevents later permission callbacks and turn
reuse. This is deliberately more restrictive than a general mode-switch bridge.
The generic metadata/probe client need not supply the provider's mode contract;
it does not establish OpenCode mode compatibility.
Provider-owned catalog discovery is **not** exempt: it receives the same
contract and independently validates the returned runtime identity/version,
initial mode state and complete initial/live model configuration before any
provider transform or request hook is registered. An injected opener honoring
the options is not assumed. Discovery closes in `finally` on success or rejection;
invalid identity/modes are rejected before reading the returned live catalog.

The bounded map holds at most 64 conversations until disposal; at most one turn
per conversation runs at once. Excess concurrent turns are rejected rather than
queued or steered. Request tickets expire after 60 seconds, are single-use and
limited to 256 pending entries. Stream buffering is bounded to 1 MiB of serialized
events. Plugin disposal aborts active work and closes owned sessions.

## Public API feasibility

The installed/published `@opencode/plugin@2.4.3` exposes:

- `ctx.provider.transform` for provider metadata and discovered model definitions.
- `ctx.aisdk.hook("sdk", ...)` and `"language"` for `LanguageModelV3` adapters.
- `ctx.session.hook("model.request", ...)` for per-request session/agent/kind routing.
- Session, permission, storage, integration, and event APIs.

`registerProvider` demonstrates provider registration plus an isolated SDK factory
using only those public imports. It takes verified catalog data and an adapter
factory; it does not fabricate either. The default plugin does not call it.
Its unit test is not an integration test against the OpenCode server. The model
package must be `aisdk:<name>` in this pinned host; the SDK hook receives `<name>`
without the prefix. Merely assigning an SDK hook to a native package string
does not establish dispatch. This underdocumented distinction was checked in
the version-tagged host source; no private Core code is imported or executed.

The built-in Claude Agent implementation is architectural reference material,
not a drop-in external plugin. It also relies on internal Core environment and
tool services. Public types alone do not prove full external-provider parity.

## Implemented M1 harness slice and remaining verification

The internal harness registers stable model option values only, never a fixed
model catalog or guessed effort variants. Missing/ambiguous selectors fail;
callers can specify a verified selector ID when optional category metadata is
absent. Every new conversation checks its own inventory and verifies model
selection acknowledgement. No account inventory is persisted or reused across
plugin lifetimes; account identity/switching remains unsupported.

The public `model.request` hook passes a one-use opaque ticket in request headers.
The adapter claims the exact session, agent, request kind, model and variant,
then uses `ctx.session.get` to resolve the session directory and `ctx.agent.get`
to reject customized build-agent restrictions. There is no global latest-session
or plugin-directory fallback. Auxiliary requests and unsupported modes cannot
open or mutate the primary ACP conversation.

AGY tool activity becomes `tool-input-*`, `tool-call` with
`providerExecuted: true`, and `tool-result` stream parts. OpenCode's outgoing
tools are removed for this provider; no host executor is registered or invoked.
Input replacement updates are accumulated until a terminal ACP tool status,
not mistaken for JSON string fragments. Failed calls remain failed; unfinished,
duplicate and unknown tool events fail closed. Usage is unknown rather than
fabricated. Model fallback/mode changes are not silently accepted.

Permissions use `ctx.permission.assert` with a dedicated `antigravity.acp`
action and exact tool-call resource, not a guessed mapping of arbitrary
`rawInput` into filesystem or command rules. The evaluation hook upgrades generic
host allow to ask and never weakens deny. Only an offered `allow_once` can be
returned after successful assertion; no rules are saved (`save: []`) and no AGY
`allow_always` is selected. Host failure/rejection becomes offered `reject_once`
or ACP cancellation. Path metadata is shown as agent-provided information, not
a validated sandbox boundary. Remembered approvals and custom/session permission
rules are deliberately unsupported in this slice. AGY's own automatic approvals
can bypass ACP prompts; host capabilities disabled is still not a sandbox.

These behaviors are established only by fake ACP streams and a public-contract
mock host. A later official-runtime metadata check established startup identity
and reported modes/model-selector structure, but blocked prompting on missing
system-prompt append support. The runtime also reported a mode-config selector,
which the current legacy-only mode contract rejects. Real host dispatch,
permission UI, adapter streaming/continuity and a compatible AGY mode contract
remain unverified; no gates were weakened.
See [M1 evidence](milestone-1.md).

## Stop conditions / unsupported behavior

- Do not enable a model picker entry before its adapter is executable.
- Do not substitute the latest user text for a full context/resume policy
  without explicitly accounting for existing conversation state.
- Titles, compaction, and transient generation must not mutate the main ACP
  conversation. Implement isolated handling or reject them explicitly.
- OpenCode Plan/custom-agent constraints must not be silently ignored by AGY.
- Never use automatic whole-turn retries for failed or interrupted edit turns.
- Do not hard-code account model IDs or infer effort variants from suffixes
  without validating the runtime's selection semantics.
- Authentication, credentials, account ownership, and execution stay with AGY.
- No local process support means no AGY provider; distinguish that condition
  from an expired login or an empty model catalog.

## Out of scope until milestone 1 is proven

Publishing, a generic "any ACP agent" provider, a localhost model proxy,
modifying OpenCode Core, background pooling across users/accounts, and
reproducing all of Claude Agent's integrations.
These exclusions also apply to the active task-tool milestone.
