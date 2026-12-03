# Research baseline

Checked on 2026-12-02. These are observations at a point in time, not immutable
API guarantees or legal advice.

## OpenCode issue #65419

Source: <https://github.com/anomalyco/opencode/issues/65419>

The proposal is for a built-in Antigravity provider, modeled on Claude Agent:
spawn the official runtime, discover account models, publish effort variants,
adapt streamed events, and bridge permissions.

At review time it was open, with no visible human maintainer approval or
linked implementation PR. A bot asked the author to wait for maintainer input.
The author reported a working bridge; that implementation was not inspected or
verified here.

The author argues that this must be built-in. We do not assume that conclusion:
current public plugin types expose useful provider, adapter, session, and
permission hooks. Equally, those hooks are not proof of complete parity with
the built-in integration.

## Official runtime

Source: <https://antigravity.google/docs/cli/acp/>

Google documents `agy acp` as a subprocess ACP server over stdin/stdout.
Authentication is performed in the official CLI and cached there. A third-party
shim over `agy -p` is unnecessary for this project.

## Current terms

Source: <https://antigravity.google/terms/> (section 6)

At review time, the terms explicitly permitted the unmodified harness through
supported interfaces, including ACP/third-party UIs, tools/subagents, and
headless use. They prohibited using Antigravity OAuth credentials outside the
official runtime, modifying/bypassing the runtime, raw-model proxying, and
sharing/pooling/reselling individual entitlements.

Earlier issue text quoted older, stricter headless/third-party language. Do not
repeat that older restriction as the current terms. Recheck the primary source
before releasing; permission to integrate is not an OpenCode maintainer approval.

Rechecked 2026-12-03: section 6 also explicitly permits supported customization
(custom agents, MCP, skills, rules, hooks, plugins and supported prompt
extensions). Keeping every native tool enabled is **not** a legal requirement
established by that text. Native-tool retention is our current milestone design.
An unmodified binary alone does not establish compliance: raw-model proxying and
credential use outside the official runtime remain prohibited by that section.
Enterprise/business arrangements may use other accepted terms; this is not a
legal guarantee.

## Approved task-tool pivot (2026-12-03)

The active direction is a standalone public-plugin tool, not the old provider.
It uses no private Core imports or Claude SDK options. Public
`@opencode/plugin@2.4.3` contracts checked locally:

- `dist/effect/tool.d.ts`: `ToolEditor.add` via `ctx.tool.transform`.
- `Tool.Info`, `Tool.Context` re-exported by `@opencode/plugin/effect`:
  host-supplied `sessionID`, `agent`, `messageID`, call `id`, Effect `progress`
  and cooperative `cancel`. A regular custom tool is not a native subagent API.
- `ctx.session.get`, directory-scoped `ctx.agent.get`, and sourced
  `ctx.permission.assert`; Effect cancellation is passed into `runPromise`.
- Official [Tools](https://opencode.ai/docs/build/plugins/server/#tools) and
  [Permissions](https://opencode.ai/docs/build/plugins/server/#permissions).
- Stable ACP
  [session config options](https://agentclientprotocol.com/protocol/v1/session-config-options):
  complete config state and acknowledged selections, explicit selector IDs
  when optional categories are absent, config modes preferred over legacy
  `modes`. This is implemented in the task-specific contract, not a relaxation
  of the historical provider's legacy-only guard.
- AGY [execution modes](https://antigravity.google/docs/cli/modes/#available-modes):
  `default` describes review/command prompting, but explicit rules and global
  permission overrides take precedence. A mode ID/name does not prove sandboxing
  or host interception of all AGY actions. No real task-mode contract is shipped.

Standalone task prompts do not need a host system-prompt append channel. They
also do not preserve arbitrary parent system semantics; constraints must be
explicitly delegated and unsupported Plan/custom/restricted host contexts fail.
Fake SDK/OS process tests are local evidence only; see [task-tool.md](task-tool.md).

The later [isolated actual-host check](host-fixtures.md) used the installed
official 2.4.3 HTTP server with fake model responses only. It verified actual
registration/dispatch and four negative cases. A bounded compatibility fix
accepts Build's exact redundant question-allow suffix; the standalone host's
additional browser/skill deny rules remain rejected. Successful ACP execution,
permission/progress/cancellation integration and UI remain unverified. Public
transcript tool success wraps a blocked domain result; it is not task success.

The later fixture review was accepted with no findings and independent
131/131/typecheck/build/format success, as reported by the user. Subsequent
[bounded read-only authority research](host-authority.md) traces the browser
denies to native attachment gating, documents action-specific permission
semantics and supported AGY candidates with their missing proofs, and concludes
**no-go under the unchanged task contract**. No runtime probes or enforcement
changes were made.

## API/version evidence

- Local `opencode --version`: **2.4.3**.
- Published `@opencode/plugin`: **2.4.3**, paired with **Effect 4.1.0**.
- Public plugin context exposes `aisdk`; its SDK/language hooks accept custom
  adapters.
- ACP SDK pinned here: **2.12.0**, using stable v1 wire bindings and the fluent
  `client()` API. The SDK package version is not the ACP wire protocol version.
- The issue mentions ACP SDK **1.6.0** and the older connection API. Do not
  copy those APIs without checking current types.
- Current stable `NewSessionResponse` types include `modes` and
  `configOptions`, but do not type the issue's `models.availableModels` field.
  At scaffold creation live runtime discovery was unverified. The later
  authorized metadata inspection below does not establish prompt integration.
  No model IDs are hard-coded.
- `agy` was not on PATH during scaffold creation. No consumer-account,
  provider-picker, or real permission-UI test has been completed.

## Milestone 1 contract inspection

The official [other editors ACP guide](https://antigravity.google/docs/ide/extensions/acp/)
now explicitly documents account-specific model and thinking-level session
options. It also says third-party models are offered only to a named editor
allowlist. This plugin identifies itself honestly as `opencode-antigravity-acp`;
it does not impersonate Zed/JetBrains/etc. Only the runtime's actual offered
values can become model IDs. No AGY execution or account probing was authorized
for the implementation slice.
During this slice `command -v agy` did find an installed CLI on PATH. It was not
started; the earlier absence observation describes scaffold creation only.

Current stable SDK types additionally support system-instruction append via
`NewSessionRequest.systemPrompt`, gated on
`InitializeResponse.agentCapabilities.sessionCapabilities.systemPrompt`. The
adapter requires this for nonempty host system text. The AGY docs reviewed do
not establish that AGY advertises it; only an approved official-runtime handshake
can settle this gate.

Public `@opencode/plugin@2.4.3` types and the version-tagged source were checked
instead of copying V1 hooks. In particular:

- `SessionModelRequest` has session/agent/model/kind and mutable `headers`, **not**
  arbitrary options or a directory. Session directory comes from `session.get`.
- `aisdk` hooks expose custom `LanguageModelV3` factories, but the provider
  package needs the pinned host's `aisdk:` compatibility-route prefix.
- `permission.assert` is Effect-native; its cancellation must be carried into
  `Effect.runPromise(..., { signal })`.
- AI SDK `tool-call.providerExecuted` and `tool-result` are preserved by the
  pinned host's stream converter. The public AI package's loop filters out
  provider-executed calls. This is source evidence, **not** a successful host
  integration test.
- Independent review found that rejecting only later `current_mode_update`
  notifications left the initial `NewSessionResponse.modes` unchecked.
  Correction: the internal harness now requires an explicit fixed-mode
  contract, bound to exact `agentInfo.name`/`version`; initial current/available
  modes must validate against it before prompting. Missing or ambiguous state
  and mode-config selectors fail closed. Early/idle/in-turn mode updates cannot
  bypass the guard. The only supplied contract is a fake-agent fixture, not an
  AGY mode-ID claim or real-runtime verification.
- Follow-up review found provider discovery had not received that same mode
  contract. Discovery now supplies it and independently validates the returned
  identity/version, initial modes and initial/live config before registration,
  including when an injected opener ignores its options. Rejected returned
  sessions close without publishing any model inventory. This still establishes
  only the fake-protocol/mock-host boundary, not real AGY compatibility.

Exact type/source references and the remaining go/no-go gates are in
[Milestone 1 evidence](milestone-1.md).

## Authorized official-runtime metadata inspection

The later 2026-12-03 task-path metadata check, distinct from the historical
provider check below, is recorded in [task-tool.md](task-tool.md#separately-authorized-official-runtime-metadata-verification).
It exposed the eight actual display names, including **Gemini 4 Hydrogen**, but
no exact **Hydrogen** match; that metadata-only check sent no prompts. After the
user confirmed the exact display name, two separately authorized fresh tasks
completed via the task runner/test-host double using acknowledged live ID
`gemini-4-hydrogen`. Both returned the expected text with `end_turn`, zero tool
events/permissions, and verified direct-child reaping; the second child required
SIGKILL cleanup escalation. See [bounded task evidence](task-tool.md#two-authorized-standalone-tasks-against-official-agy).
The temporary `default` config-mode contract verified documented baseline
semantics and representation, not uninspected effective permission overrides
or a sandbox. This is official-runtime generation evidence, not actual OpenCode
host/UI verification. The provider append and legacy-mode gates remain unchanged.

On 2026-12-02 the user explicitly authorized testing the existing account with
Hydrogen, with at most two benign prompts **only if** the existing capability
and mode gates were established. Only metadata inspection ran, in a fresh
disposable workspace under the approved OpenCode temporary directory.

- `agy --version` and ACP `agentInfo.version` both reported **1.5.22**;
  `agentInfo.name` was **Antigravity ACP Server**, ACP protocol **1**.
- `initialize.agentCapabilities.sessionCapabilities` advertised `resume`,
  `close`, `load`, `list` and `additionalDirectories`; **`systemPrompt` was
  absent**. Stable append support therefore was not advertised. The adapter
  requires that capability and no unsupported field or workaround was tried.
- `session/new` succeeded without a reported authentication error. Both legacy
  `modes.currentModeId` and the category-`mode` config selector reported
  **`default`**. The returned description was “Ask before edits and commands,
  per your permission settings.” The official
  [execution-mode documentation](https://antigravity.google/docs/cli/modes/)
  describes that mode's review/command behavior and warns that explicit
  permission rules/overrides still take precedence. This is not a sandbox proof.
- The returned mode config selector is a representation the current legacy-only
  provider contract rejects, independently of the missing append capability.
  No real AGY mode contract was created.
- The stable model selector was `id: "model"`, category `model`, type `select`,
  with eight values. None matched the exact display name **Hydrogen** (ignoring
  case and surrounding whitespace). Hydrogen was **not unambiguously resolved,
  selected or prompted**; this is not a claim about all account entitlements.
- Zero model prompts, model-selection changes, permission requests or tool
  updates occurred. The ACP process exited with code 0 and was verified reaped;
  the disposable workspace remained empty.

The harness emitted only allowlisted sanitized fields, not account details,
auth methods, session IDs, `_meta`, stderr, credentials or raw ACP messages. No
raw probe output is stored in the repository. Full real OpenCode integration,
Hydrogen generation, quota and conversation continuity remain unproven. This
metadata result is a concrete no-go for the current adapter/runtime combination,
not a reason to relax the existing gates.

References:

- <https://opencode.ai/docs/build/plugins>
- <https://opencode.ai/docs/build/plugins/effect>
- <https://opencode.ai/docs/build/plugins/server>
- <https://agentclientprotocol.com/libraries/typescript>
- <https://github.com/anomalyco/opencode/blob/dev/packages/plugin/src/effect/aisdk.ts>
- <https://github.com/anomalyco/opencode/blob/dev/packages/core/src/plugin/provider/claude-agent/aisdk.ts>
- <https://github.com/anomalyco/opencode/blob/dev/packages/core/src/plugin/provider/claude-agent/index.ts>

The `dev` links move. Implementation decisions should be checked against the
pinned published SDK and the actual runtime, not copied blindly from `dev`.
