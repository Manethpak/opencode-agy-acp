# Milestone 1: implementation slice and evidence

Checked against the pinned packages on 2026-12-02. **Milestone 1 is not complete.
The default plugin remains inert.**

## Decision

**Go for the bounded, internal protocol/mock-host slice; no-go for activation.**
Contract inspection found no proven missing public host API for this slice.
That is not evidence that real OpenCode/AGY integration works. The original
implementation/review slices used no official runtime. A later explicitly
authorized metadata inspection of AGY 1.5.22 found a blocking missing capability
and stopped before model selection/prompts; see the separate evidence below.
No login, credential access by the harness or user-configuration changes occurred.

`src/provider/runtime.ts` is an internal explicit-registration seam for tests
and a separately approved integration harness. `src/index.ts` does not import
or call it, and the package exposes no enablement flag. Loading the default
plugin still only logs that the scaffold loaded.

## Demonstrated locally

- The stable ACP `configOptions` model selector yields actual agent-supplied
  IDs, including grouped options; an explicitly verified selector ID handles
  missing optional category metadata. Empty/ambiguous/duplicate inventories
  fail, and live model changes require acknowledgement. No placeholder IDs,
  effort suffixes, unstable wire fields or persistent account catalog are used.
- The public provider transform plus SDK hook returns an executable
  `LanguageModelV3` adapter. `aisdk:` selects the pinned host's compatibility
  route; this is different from a native `model(modelID, settings)` package.
- One-use headers route requests to the exact OpenCode session. Directory,
  agent and restrictions are resolved through public APIs. Concurrent sessions
  cannot share an ACP conversation; one conversation accepts only one active
  turn and never automatically retries failed edit turns.
- Fresh text-only histories can stream and then continue on the same ACP
  session when the complete preceding semantic transcript matches. Existing
  history, divergence, moves, model switches, forks, subagents, reverts and
  recovery fail explicitly instead of replaying or dropping context.
- Host system text uses ACP's capability-gated **append** system prompt,
  preserving AGY's own instructions, tools and loop.
- The internal harness additionally requires a caller-attested fixed-mode
  contract with exact agent name/version, expected ACP mode ID and written
  mode-semantics verification. No AGY mode ID or contract is supplied.
  Initial current/available modes are validated before prompting; missing,
  malformed, unlisted, duplicate or unsupported mode state cannot dispatch a
  user prompt or host permission assertion.
- Text/reasoning fragment order, completed/failed AGY tools, tool-input field
  replacements and final stop reasons are represented in V3 events.
  Provider-executed flags are always set on tool calls. No host tool executor is
  registered or called. Unknown usage stays unknown.
- A dedicated permission evaluation policy forces ordinary host allow to ask
  without weakening deny. Only offered once-only approvals are selected;
  rejection/failure/malformed requests/abort cannot become approval.
  Persistent approvals and inferred command/path permission rules are not
  implemented. AGY-side automatic permissions remain outside this bridge.
- Abort signals, stream-reader cancellation, request failures, output-buffer
  overflow and plugin disposal stop/close owned work. Interrupted/failed
  conversations become terminal until explicit recovery is implemented.
- Plan/customized build agents, auxiliary title/compaction/generate calls,
  stateless/nonstreaming generation, attachments, effort variants, raw-model
  generation settings, forced host tool calls and unexpected mode/model changes
  are explicitly unsupported.

## What the tests do not establish

The fake agents use real ACP SDK JSON-RPC streams, but they are not AGY. The mock
host implements a narrow public plugin contract, but it is not an OpenCode
server. Assertions about no host executor concern that test harness. Reading
the host converter/AI loop is separate source evidence, not runtime proof.
Package-loader smoke checks establish only that the inert package can be
resolved/loaded, not that a provider runs in a real host.

No account identity API, account switching, real picker model, real permission
UI, full host history round trip or official-runtime stream has been verified.
Strict transcript checks intentionally fail if OpenCode rewrites history in a
way this adapter has not validated. Host generation defaults can also expose
unsupported raw-model settings; do not relax gates without checking semantics.

## Initial-mode review correction

Independent review found that the first implementation rejected only later
`current_mode_update` notifications, not `NewSessionResponse.modes`. The
correction is deliberately a fixed **legacy modes** contract, not a general
ACP mode mapper:

- Registration without the explicit contract fails before launching a process
  or publishing models. The contract is copied/frozen and scoped to the exact
  initialized `agentInfo.name` and `agentInfo.version`.
- `modes` must be present, with a nonempty current ID and nonempty available
  modes containing unique nonempty IDs and required string labels. The current
  ID must be listed exactly once and equal the explicitly expected ID. Labels
  such as “Build” or “Safe Build” have no authority. Unselected alternatives are
  not enabled; this slice never sends a mode-selection request.
- A category-`mode` config selector is a different representation, so this
  legacy-only contract rejects it on initial session creation, model selection
  and notifications rather than assuming its values equal legacy mode IDs.
- All later legacy mode notifications, even same-ID notifications, close the
  guarded connection. This includes updates before `session/new` returns,
  during model selection, while idle and during a turn. Permission callbacks
  also deny after connection closure. The adapter rechecks the opened session's
  initial state and post-selection config before user dispatch.
- Regression tests use only a clearly labelled fake-agent contract. They
  assert **zero user prompts and zero host permission assertions** for invalid
  initial modes, early updates and pre-prompt mode changes. The positive fixture
  dispatches exactly one intended prompt; it proves no real AGY mode semantics.
  An idle update prevents the second prompt, and an in-turn update prevents
  queued host permission approval.

`verification` is an auditable caller attestation, not a proof supplied by an ID,
friendly label or type. The real activation gate must establish exact
runtime/version mode semantics, including how automatic approvals interact with
the permission bridge and whether the runtime uses legacy or config-option
modes. No real-runtime check was authorized during those implementation/review
slices. The later authorized inspection below observed startup mode metadata,
but did not produce a compatible verified provider contract. Mode metadata alone
does not establish an OS sandbox or constrain independent AGY operations.

## Discovery/registration review correction

A targeted follow-up review found that catalog discovery did not receive the
mode contract, even though prompt dispatch did. The provider discovery path now:

- Sends the same frozen contract to the opener.
- Independently checks the returned live connection is open, validates exact
  agent identity/version and initial modes, and requires a valid initial model
  configuration before reading its live inventory. Initial/current mode-config
  selectors and missing/malformed/ambiguous model configuration fail closed.
- Snapshots and validates the live model config as well; the initial response
  does not excuse an invalid live getter. No provider transform, model inventory
  or request hook is registered before all these checks pass.
- Closes returned discovery sessions in `finally`, for both success and
  rejection. A factory that throws before returning still owns its own cleanup,
  as `spawnAntigravity` does.

Twenty focused fixture-only regression tests were added: one valid discovery
publishes only its returned model IDs and closes without prompting; nineteen
invalid cases deliberately use an opener that ignores the supplied contract.
Each rejected returned session closes, with **zero published inventories, zero
request hooks, zero user prompts and zero host permission assertions**.
Invalid identity/mode/initial config cases also assert that the returned live
catalog getter was never read. Cases include unknown identity/version,
absent/malformed/ambiguous modes, unsupported current mode despite a friendly
label, invalid initial/live model config, mode config selectors and a closed
connection.

Prompt-mode regressions use separate valid discovery fixtures so that their
original before-prompt checks still execute. Neither fixture path establishes
real runtime semantics. The later real metadata-only result is distinct below;
real prompting and actual OpenCode-host integration remain unperformed.

## Authorized existing-account Hydrogen inspection

The user explicitly authorized the installed official runtime against the
existing account with Hydrogen, using a fresh disposable workspace and at most
two benign text prompts **only after** the current capability/mode gates were
honestly established. The temporary inspection harness contained no prompt or
model-setting call. It launched exactly `agy acp`, with `shell: false`, and used
the public pinned ACP SDK, honest `opencode-antigravity-acp` client identity,
no filesystem/terminal host capabilities and default-deny permissions.

Sanitized observations on 2026-12-02:

- `agy --version`: **1.5.22**. ACP protocol: **1**. Reported agent identity:
  **Antigravity ACP Server / 1.5.22**.
- `initialize.agentCapabilities`: `loadSession: true`; prompt capabilities:
  image `true`, audio `false`, embedded context `true`. Stable session
  capabilities contained `resume`, `close`, `load`, `list` and
  `additionalDirectories`. **`sessionCapabilities.systemPrompt` was absent.**
- `session/new` succeeded without an authentication error. Initial legacy mode
  and mode-config current value were both **`default`**. Offered mode IDs:
  `default`, `accept-edits`, `auto`, `plan`. The actual `default` description was
  “Ask before edits and commands, per your permission settings.” The official
  [execution-mode guide](https://antigravity.google/docs/cli/modes/) documents
  review/command prompts and precedence of permission rules/overrides; no
  stronger containment or permission guarantee is inferred from the label.
- Config selectors: `model` (category `model`, select, **8** values),
  `thought_level` (category `thought_level`, select, **4** values), and `mode`
  (category `mode`, select, **4** values). The mode-config representation is
  independently unsupported by the current legacy-only contract.
- **No exact Hydrogen display-name match** appeared in the model selector,
  comparing case-insensitively and trimming surrounding whitespace. No ID was
  guessed, no similar model was chosen, and no model selection/acknowledgement
  was attempted. This limited matching result is not an entitlement diagnosis.
- **0 of 2 authorized prompts sent**, **0 permission requests**, **0 tool
  updates**. No generation, quota, follow-up continuity or adapter/host stream
  result is claimed.
- The child exited with code **0**, no signal, and was verified reaped by the
  process owner. The disposable workspace had **0 entries** afterward. Nothing
  from the inspection remains running.

**Decision: stop before prompts.** The required supported system-prompt append
capability was not advertised, and the present adapter also rejects the observed
mode-config representation. No safety contract, provider registration, default
activation, user/OpenCode configuration, login, credentials, mode or model
settings were changed. The inspection was official ACP/account metadata only,
not a real OpenCode-host test. Only allowlisted sanitized fields were emitted;
no account identifiers, session IDs, auth payloads, `_meta`, stderr or raw
protocol output were saved in the repository.

## Exact pinned contract references

Installed package declarations:

- `@opencode/plugin@2.4.3`:
  `dist/effect/session.d.ts` (`SessionRequestOptions`, `SessionModelRequest`,
  `SessionRequestKind`, `SessionHooks`); `dist/effect/aisdk.d.ts`
  (`AISDKHooks`); `dist/effect/permission.d.ts` (`PermissionEvaluation`,
  `PermissionDomain.assert`); `dist/permission.d.ts` (`AssertInput`);
  `dist/effect/provider.d.ts` (`ProviderEditor`).
- `@opencode/client@2.4.3`: `dist/effect/api/api.d.ts`
  (`SessionGetOutput = Session.Info`, `AgentGetOutput`, location-scoped agent
  lookup). These APIs are exposed through the plugin context; production code
  does not import private Core services.
- `@ai-sdk/provider@3.0.8`: `dist/index.d.ts`
  (`LanguageModelV3`, `LanguageModelV3CallOptions.headers`,
  `LanguageModelV3ToolCall.providerExecuted`, `LanguageModelV3ToolResult`,
  `LanguageModelV3StreamPart`, `LanguageModelV3Usage`).
- `@agentclientprotocol/sdk@2.12.0` stable v1:
  `dist/v1/schema/types.gen.d.ts` (`NewSessionResponse.configOptions`/`modes`,
  `SessionModeState.currentModeId`/`availableModes`, `CurrentModeUpdate`,
  `SessionConfigOption`, `NewSessionRequest.systemPrompt`,
  `SessionSystemPromptCapabilities`, `ToolCallUpdate`,
  `SetSessionConfigOptionRequest/Response`, `StopReason`).
- Effect **4.1.0**, matching the pinned plugin dependency. No bundled Effect or
  dependency overrides were added.

Official docs:

- <https://opencode.ai/docs/build/plugins>
- <https://opencode.ai/docs/build/plugins/effect>
- <https://opencode.ai/docs/build/plugins/server>
- <https://antigravity.google/docs/cli/acp/>
- <https://antigravity.google/docs/ide/extensions/acp/>
- <https://agentclientprotocol.com/protocol/session-config-options>

Version-tagged host source inspected read-only (not imported/executed):

- [aisdk-native.ts](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/aisdk-native.ts):
  `AISDK_PREFIX`, `isAISDK`, `packageName`.
- [aisdk.ts](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/aisdk.ts):
  `modelFromLanguage`, `callOptions`, `streamPartEvents` (preserves tool
  ownership and emits provider-executed tool results).
- [permission.ts](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/permission.ts):
  `evaluateInput` (deny precedes hooks; allow-to-ask downgrade supported),
  `assert`, `reply` (`save: []` cannot persist a broad approval).
- Installed public `@opencode/ai@2.4.3` `dist/loop.js`, `pendingCalls`:
  `response.toolCalls.filter((call) => call.providerExecuted !== true)`.

## Local verification

- Node `v24.18.1`.
- `npm run check`: strict TypeScript check, **76 passing tests**, then a
  successful declaration/JavaScript build.
- The initial-mode correction added 17 tests to the earlier 39-test slice.
- The discovery correction added 20 tests to that 56-test baseline.
- `npm run format:check`: passed.
- `npm ls @opencode/plugin effect @agentclientprotocol/sdk @ai-sdk/provider`:
  exact intended versions; one deduplicated Effect 4.1.0 runtime.
- `@opencode/plugin/host` `Host.resolve` / `Host.load` against the built package:
  resolved `dist/src/index.js` and returned plugin ID `antigravity-acp`.
  This is a public package-loader check, not a real host provider test. Node
  emitted its experimental VM loader warning. An initial invocation with
  `node --input-type=module -e` failed because the loader worker inherits that
  file-incompatible flag; ordinary `node -e` succeeded without changing files
  or the host.
- `command -v agy` found an installed CLI. No AGY version/ACP command, login or
  account prompt was executed during the original implementation/review phase.
  The later explicitly authorized version/ACP metadata commands are recorded
  separately above; no account prompts ran.

## Remaining gates

1. Disposable real OpenCode host harness: verify package routing/header
   propagation, generation defaults, tools displayed without execution, and
   exact transcript persistence. No private-Core test import is an acceptable
   substitute.
2. **Current official-runtime gate failed:** AGY 1.5.22 did not advertise
   system-prompt append support and returned a mode-config representation the
   current contract rejects. A supported capability/explicitly agreed bounded
   design is needed before a new compatible runtime/version mode contract or
   prompt test; do not drop host instructions, guess IDs or use undocumented
   extensions. Hydrogen is still unresolved under the exact-match check.
3. Explicitly approved real prompts: one turn, follow-up continuity, displayed
   AGY tool, once-only approval, rejection and cancellation through the real
   host UI. Verify unsupported Plan/custom/auxiliary paths do not execute.
4. The already-approved independent read-only review and re-run
   `npm run check` / `npm run format:check`.
   Only after all required integration gates pass should activation be
   considered as a separate, bounded change.
