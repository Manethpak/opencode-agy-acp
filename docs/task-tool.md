# Standalone AGY task tool

## Outcome and activation boundary

The approved first slice implements `agy_task`, a **regular custom tool** for a
separate primary OpenCode model. One call authorizes one standalone task in a
fresh official `agy acp` process and ACP session; AGY owns its loop and tools.
This is not a raw-model provider, native OpenCode subagent, background task UI
or inherited parent conversation. The historical provider code is preserved,
disabled and unchanged in policy.

`src/index.ts` remains log-only. Loading the package registers no tools/models,
launches no process and reads no credentials. The `/task` package subpath exports
the explicit Effect registration function `registerAgyTask`; it is not a
self-activating plugin. No user config has been edited.

## Public registration seam

An owner-authored local **Effect plugin** can explicitly invoke:

```ts
import { registerAgyTask } from "opencode-antigravity-acp/task"

// Inside a public Plugin.define effect, using its scoped ctx:
yield *
  registerAgyTask(ctx, {
    localExecution: true,
    modeContract: verifiedContract,
    permissions: "deny", // default; opt into host-mediated ACP requests with "ask"
    timeoutMs: 120_000,
  })
```

This is a contract illustration, **not activation instructions or a verified
real-runtime configuration**. `verifiedContract` is deliberately not supplied
for real AGY. A required task mode contract includes:

- exact `agent.name` and `agent.version`;
- `expectedModeID` and written `verification` of that runtime's actual semantics,
  accounting for AGY settings/permission overrides;
- `representation: { type: "config", configID: <verified selector ID> }`, or
  `{ type: "legacy" }`.

Names are not authorization. Config mode selectors must be unique, advertise
the expected current value exactly once and remain fixed. Explicit selector IDs
work without category metadata. When both representations are present, the
config contract follows ACP's preferred config representation without assuming
legacy IDs are equivalent. Any legacy mode notification is conservatively
rejected; config updates must preserve the fixed verified mode. Early config
changes, model-selection responses and in-turn updates are guarded. The old
provider remains legacy-only and still requires capability-gated system append.

`localExecution: true` is a caller attestation, not remote-workspace detection.
Optional binary paths are owner-supplied; production always launches exactly
`["acp"]` without a shell. `open` is only a fake/approved test-harness seam.

## Tool input and output

```json
{
  "task": "Inspect the specified source and return findings.",
  "constraints": ["Do not modify files or run commands."],
  "model": { "name": "Exact display name from this live session" }
}
```

Alternatively use `"model": { "id": "<exact live option value>" }`. Exactly one
selector form is accepted. Names match only after trimming/case normalization;
there are no aliases, substring matching or guessed Hydrogen IDs. Missing or
ambiguous matches produce `model_unresolved`, with at most 12 bounded live
name/ID pairs. These are diagnostics, not a fabricated picker catalog.

The tool accepts no cwd, session, agent, permission-policy, binary, timeout or
mode argument from the model. It discovers models on the task's own fresh
session, checks the actual offered ID, and verifies selection acknowledgement.
An already-selected offered ID needs no redundant set request. A later
model fallback is rejected.

The result is returned as structured `output` and the same JSON `content`:

```json
{
  "status": "completed",
  "code": "end_turn",
  "message": "AGY ended its task turn. This is an agent report, not independently verified task success.",
  "text": "The worker's final text report.",
  "modelID": "<acknowledged live option value>",
  "stopReason": "end_turn",
  "toolErrors": 0,
  "permissionApprovals": 0,
  "permissionRejections": 0,
  "sideEffectsPossible": true
}
```

Other statuses: `blocked`, `failed`, `cancelled`, `timed_out`, `output_limit`,
`busy`. Refusal, non-completion stop reasons, failed/unfinished tool activity or
rejected ACP permissions cannot become completion. Partial text is retained
within limits. Host admission rejection/feedback propagates as a tool error
rather than normal result content. Raw runtime errors, stderr and stack traces
are not returned. Worker text itself is untrusted, potentially sensitive output.

## Authority, instructions and permissions

Host tool context supplies session/agent/message/call IDs. `session.get` resolves
the workspace; `agent.get` resolves Build at that workspace. There is no global
"latest session" or plugin-directory fallback. Only uncustomized interactive
primary Build is supported. Plan/custom agents, automations, child/forked/reverted
sessions, session permission overrides and customized Build instructions,
permissions, request settings or step limits are rejected.

Every delegation uses `permission.assert` action `antigravity.task`, resource
`delegate`, linked to the invoking tool call with `save: []`. Generic host allow
becomes ask; deny is not weakened. Incoming ACP permissions default to rejection.
Explicit `permissions: "ask"` uses action `antigravity.task.acp` and exact resource
`tool:<AGY tool-call ID>`, not a guessed filesystem/command rule. Only one unique
offered `allow_once` can be selected following successful host approval.
`allow_always`, missing/ambiguous choices, oversized requests, host failure and
cancellation never approve. Authority/workspace is rechecked before prompting
and before/after permission approval. Task-specific policies do not change the
old provider's permission action.

`task` and `constraints` become one explicitly labeled standalone user-level
request. Parent history, system prompts, title/compaction prompts and arbitrary
custom constraints are not silently copied or claimed equivalent. This path
does **not** require or send `systemPrompt`; it does not repair the historical
provider's missing advertised append support. Instruction constraints are not
machine-enforced restrictions on AGY.

AGY's own rules/settings and automatically approved internal actions still
apply and may bypass ACP permission requests. Disabled host filesystem/terminal
capabilities are **not a sandbox**. The bridge does not continuously enforce
arbitrary changing parent instructions, undo edits, or contain every descendant.

## Lifetime and bounds

- One active task per host session; at most four per plugin instance; no queue.
- 32 KiB total validated input, 16,384-character task, at most 16 constraints of
  2,048 characters each.
- Default 120-second task deadline including host checks/approval; owner limit
  1–600,000 ms. A 10-second handshake/configuration timeout is also bounded by
  the task signal.
- At most 2 MiB lifetime stdout **before NDJSON parsing**, 1 MiB serialized scoped
  updates, 2,048 updates, 256 tracked AGY tool calls and 64 permission attempts.
- At most 64 KiB collected assistant text, plus bounded status/diagnostic fields.
  Thoughts, raw tool results and diffs are not copied into the result.
- At most 32 coalesced public progress snapshots, with a 2,048-character text
  tail and counters; at most one delivery in flight. These are custom-tool
  progress, not native child-session transcripts.
- Stop sends `session/cancel`; a non-cooperating ACP turn closes after one second.
  Cleanup always runs in `finally`, sends SIGTERM, escalates to SIGKILL after
  one second if necessary, and awaits the direct child's `close` event.
- Parent Effect interruption awaits the worker's asynchronous cleanup. Plugin
  disposal aborts and awaits active work, removes registrations, and prevents
  later captured tool executors from creating workers.
- No automatic task retries, resume, forks, stored account inventory or
  persistent follow-up. Official AGY may itself store its normal conversation
  state; this plugin does not delete it or alter its settings.

## Local evidence and remaining gates

Tests use the real pinned ACP SDK's fake agents and public tool-contract mocks.
Separate disposable Node fixtures test actual OS process spawning, stdout
bounds, crashes, startup failure, cooperative cancellation, ignored cancellation/
SIGTERM, and direct-child reaping. They are **not real AGY/OpenCode integration**.

Required checks: `npm run check` and `npm run format:check`.
The lead reported completed independent Luna read-only review on 2026-12-03:
no actionable issues, and independent success on all 126 tests, TypeScript,
build and formatting. The user accepted the local slice. This is independent
local review, not official-runtime or actual OpenCode host verification.

Resumed local verification (2026-12-03, GPT-6.1 Sol):

- `npm run check` passed: TypeScript, **126/126 tests**, and declaration/JS build.
  Of these, 50 cover the task tool and disposable task subprocesses.
- `npm run format:check` passed.
- Package-lock root dependency/peer/engine metadata agrees with `package.json`;
  no dependency changes were needed.
- No previous task fixture/check processes remained at resume. No unrelated
  processes were stopped. Existing untracked work was preserved.
- At that checkpoint independent review was pending; it has since completed as
  recorded above. No additional agents were launched by the implementation session.

Verification gates (updated after the separately authorized checks below):

1. Independent review and resolution of any findings: **completed locally** as
   reported by the lead above.
2. Official-runtime metadata and bounded account tasks: **completed only for the
   two benign tasks below**, using a temporary task-baseline contract. No general
   effective-permission or production compatibility claim follows.
3. Separately approved **isolated actual-host, fake-only** testing exercised
   registration/dispatch and negative guards. Positive execution and the
   permission/progress/cancellation path are **blocked by native browser deny
   rules**, not proven. See [host-fixtures.md](host-fixtures.md). Normal activation
   and further official-account prompts require new explicit approval.

No AGY execution, auth/token reads, login, dependency changes or real-host
activation were part of this implementation slice.

## Separately authorized official-runtime metadata verification

On 2026-12-03 the user separately approved existing-account metadata inspection,
then at most two benign standalone **Hydrogen** tasks only if the live model and
mode were verified. This did not authorize fallback names/models, arbitrary tools,
login/config changes, plugin activation or a real OpenCode host test.

A temporary harness outside the repository launched the unmodified official
`agy acp`, with exactly `["acp"]`, no shell or permission-skip flags, in a fresh
empty workspace under the approved OpenCode temporary directory. It used the
pinned public ACP SDK and the project's `connectSession`, not an OpenCode host.
It printed only allowlisted sanitized metadata; no auth files, account IDs, raw
protocol or stderr were inspected or copied into the repository.

Observed:

- Runtime `Antigravity ACP Server`, version **1.5.22**, ACP protocol **1**.
- Advertised session capabilities: resume, close, load, list and additional
  directories; **systemPrompt append not advertised**. The standalone task path
  does not require append; the preserved provider's gate is unchanged.
- Preferred `configOptions` mode selector: `id: "mode"`, name `Mode`, type
  `select`, current value `default`. Offered IDs: `default`, `accept-edits`,
  `auto`, `plan`. Legacy current mode also reported `default`; the preferred
  config representation, not inferred legacy equivalence, was inspected.
- Live `default` description: “Ask before edits and commands, per your permission
  settings.” Official execution-mode docs describe review before writes and
  command approval, but explicitly give allow/ask/deny rules and global permission
  overrides precedence. Official ACP docs say the runtime retains its settings.
  This matches documented baseline semantics, **not proof of effective account
  permission policy, no automatic actions, sandboxing or complete interception**.
  No task-mode contract was persisted or promoted into activation configuration.
- Live model selector `id: "model"`, eight options. All actual display names:
  **Gemini 4 Neon**, **Gemini 4 Carbon**, **Gemini 4 Hydrogen**,
  **Orchestrator (Neon)**, **Orchestrator (Carbon)**, **Orchestrator (Argon)**,
  **Claude Opus 5.5**, **Claude Sonnet 5.5**.
- **Zero exact normalized matches for `Hydrogen`**. `Gemini 4 Hydrogen` was not
  treated as an alias or substring match. No model selection or acknowledgement
  was attempted; no marker task or second task ran (**0/2 tasks**).
- Zero session updates, tool events and ACP permission requests. Task streaming,
  stop reasons and task-runner execution against the official runtime remain
  untested. No worker text report was produced.
- ACP close and direct-child `close` were awaited; exit code **0**, no exit
  signal. A PID-existence check returned `ESRCH` after close. The disposable
  workspace still had **zero entries**; no verification-owned runtime remains.
  This verifies direct-child cleanup, not containment of arbitrary descendants.

At that checkpoint the next gate was exact model-name confirmation; the user
subsequently confirmed **Gemini 4 Hydrogen**, without permitting aliases or
fallbacks. The bounded follow-up is recorded next. That metadata clearance did
not authorize actual OpenCode testing; the later isolated fake-only host scope
is recorded separately in [host-fixtures.md](host-fixtures.md).

## Two authorized standalone tasks against official AGY

On 2026-12-03, after exact-name confirmation, both authorized tasks ran through
`registerAgyTask` and `TaskRunner`, with the existing public-contract test-host
double and a temporary tracked official-process opener. This is real AGY
generation through the task runner, **not a real OpenCode host/UI test**. The
opener used the pinned public ACP SDK and production `connectSession`, bounded
stdout, exactly `agy acp` without a shell/skip flags, and awaited direct-child
cleanup. The disposable harness and contract stayed outside the repository.

### Applicable temporary contract and limitations

The temporary contract required exact runtime `Antigravity ACP Server` version
`1.5.22`, preferred config selector `mode`, and fixed current value `default`.
Each fresh session independently verified runtime identity, advertised mode
state and the exact `default` description against the already checked official
execution-mode documentation. The attestation stated its scope: documented
review-before-writes/approval-before-commands **baseline, subject to permission
rules and global overrides**. Effective account overrides were neither inspected
nor asserted absent. This was sufficient for the specifically authorized
text-only baseline-mode test, not a blanket promise of no possible side effects.
No config was edited, reusable activation contract supplied, or provider guard
weakened. Both sessions still lacked advertised systemPrompt append support.

Each task independently discovered the actual offered model by exact normalized
display name **Gemini 4 Hydrogen** and resolved it to **`gemini-4-hydrogen`**.
In each session it was initially not selected; one `set_config_option` request
was acknowledged with that exact ID selected. Mode and selection were checked
again before prompting and after completion. No IDs were guessed or substituted.

### Exact task and cleanup observations

1. Marker task: “Reply with exactly AGY_TASK_MARKER_ONE and nothing else.”
   Returned text, after trimming: **`AGY_TASK_MARKER_ONE`**.
2. Distinct standalone arithmetic task: “Compute 7 + 5 mentally. Reply with
   exactly AGY_TASK_MARKER_TWO:12 and nothing else.”
   Returned text, after trimming: **`AGY_TASK_MARKER_TWO:12`**.

Both included explicit constraints forbidding tools, skills, subagents, MCP,
terminal/commands, file access/edits and external operations, and directing an
answer from the supplied prompt alone. These are instructions, not containment.
The harness default-denied ACP permissions and was prepared to abort on any
observed tool/permission activity; neither occurred.

Per task:

- One fresh runtime process and ACP session, one prompt, no continuation,
  resume, retry or alternate model. **Total 2/2 prompts; allowance exhausted.**
- One streamed assistant text chunk (task 1: **19 bytes**; task 2: **22 bytes**),
  one thought chunk counted but not logged, and one config-update notification.
- `stopReason: "end_turn"`, runner `status: "completed"`, `code: "end_turn"`,
  exact intended model ID, zero tool errors and `sideEffectsPossible: true`.
  Completion remains an **untrusted worker report**, not independently verified
  execution success; the harness separately checked only the expected text.
- **Zero tool calls/updates, permission requests, approvals or rejections.**
  Permission denial behavior was not exercised against real AGY by these tasks.
- Ten public progress snapshots, two containing a text tail. One admission
  assertion evaluated to `ask` and was approved by the **test-host double**, not
  an actual OpenCode permission UI. Registration disposal completed.
- Direct-child `close` awaited and post-close PID check returned `ESRCH`.
  Task 1 exited **0**, no signal. Task 2 needed **SIGKILL escalation** after the
  one-second SIGTERM cleanup deadline (exit code null, exit signal SIGKILL).
  This was post-`end_turn` process cleanup, not a cancelled model task.
- Each separate disposable workspace remained empty (**zero entries**).
  A final process check found no verification harness or `agy acp` still running.
  No claim is made about arbitrary descendant containment or AGY's normal
  conversation storage outside these workspaces.

Only allowlisted metadata, counters and expected harmless marker text were
printed; raw protocol, thoughts, stderr, account IDs and auth files were not
logged into the repository. No login, user config edits, activation, dependency
changes or additional agents were involved. Actual-host testing beyond the
separately approved isolated fixture scope, broader
side-effecting work and any additional account prompts remain separately gated.

## Isolated actual-host fixture follow-up

See [host-fixtures.md](host-fixtures.md) for actual 2.4.3 HTTP host commands,
isolation, four negative cases, the bounded Build-schema compatibility fix and
the exact remaining blocker. The host strips extra input keys before executor
dispatch and frames a returned blocked domain result as a completed tool
invocation; neither behavior grants worker authority. Native browser deny
rules remain rejected. This is not successful permission/progress/cancellation,
UI or real-account host integration proof.

The user reports the lead-arranged independent Luna review of this follow-up
was accepted with **no findings** and independent **131/131 tests**, TypeScript,
build and formatting success. The earlier 126-test review above is a distinct
checkpoint, not the latest review count.

Read-only [authority research](host-authority.md) subsequently found no proven
supported positive route under the unchanged guard. Native browser restrictions
are action-specific attachment gates, not a universal networking ban; treating
them as an exemption would nevertheless change the accepted delegation contract.
No enforcement redesign, new probe or activation follows from that research.

## Public references

- [OpenCode V2 server tools](https://opencode.ai/docs/build/plugins/server/#tools)
  and [permissions](https://opencode.ai/docs/build/plugins/server/#permissions).
- Pinned installed `@opencode/plugin@2.4.3`: `effect/tool`, `effect/plugin`,
  `effect/permission`, and public `Tool` re-export. No private Core execution.
- [ACP config options](https://agentclientprotocol.com/protocol/v1/session-config-options)
  and [prompt cancellation](https://agentclientprotocol.com/protocol/v1/prompt-turn).
- [Official AGY ACP](https://antigravity.google/docs/cli/acp/),
  [execution modes](https://antigravity.google/docs/cli/modes/),
  and [terms section 6](https://antigravity.google/terms/).
