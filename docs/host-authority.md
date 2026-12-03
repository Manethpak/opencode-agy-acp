# Positive actual-host delegation: bounded authority research

## Outcome (2026-12-03)

**No-go for positive actual-host `agy_task` execution under the current contract.**
No proven supported stock Build context satisfies the existing guard, and no
version-bound AGY enforcement equivalent for both native restrictions was
established. This is an evidence gap, not a claim that supported customization
is impossible. Stop here; no permission normalization or enforcement redesign
is authorized by this research.

Scope: public official documentation, installed public declarations and
read-only OpenCode `v2.4.3` source. No host/AGY probes, account prompts, auth
reads, settings/dependency changes or activation. The **2/2 Hydrogen allowance
remains exhausted**. Moving official AGY docs describe supported features today;
they are not proof those features behave identically in installed AGY 1.5.22.

## Exact OpenCode authority semantics

- Permissions match an **action and resource**, using whole-value wildcard
  patterns and the last matching rule. Resolved invoking-agent rules and session
  rules form configured policy. A configured deny returns before evaluation
  hooks; saved decisions and hooks do not erase that configured deny.
- Public custom tools enforce the actions they explicitly assert. Our actions
  `antigravity.task` and `antigravity.task.acp` are independent of `browser` and
  `skill`. Approval of delegation is not recursive authorization or host
  enforcement of AGY's internal actions.
- Native `browser:* deny` hides/denies the OpenCode desktop-browser tools.
  `skill:browser deny` denies loading the named OpenCode browser skill.
  Neither alone is a universal ban on `webfetch`, shell networking or all
  browser software. Do not silently broaden their meaning, but do not silently
  treat them as irrelevant to external delegation either.
- The task guard's exact baseline comparison is an **additional project
  delegation constraint**, not a claim that OpenCode automatically applies
  native browser assertions to every plugin tool. Any action-scoped exemption
  would change that accepted contract and needs separate agreement.
- Native subagent dispatch asserts the parent's `subagent` permission, then
  creates a child using the selected agent. Official docs say custom subagents
  use their own agent permissions; do not assume arbitrary parent-agent rules
  are copied wholesale. An external custom-tool worker gets neither a native
  child session nor a permission inheritance bridge automatically.

## Origin of the native denies and supported host candidates

The browser plugin's `connection.ts` registers an agent transform that appends
both denies to **every agent**, after configuration. Its `machine.ts` defines
the two exact access entries. These are an attachment availability gate, not
Build's base definition: stock Build itself adds the redundant question allow.

A real desktop-browser attachment appends corresponding **session allows**;
detach/revocation removes them. The browser plugin also checks original
configured browser denies so an attachment cannot authorize a browser operation
for an agent denied that operation by configuration. Child-session attachment
grants are subject to revocation. This is not a public blanket delegation grant.

Consequences for the unchanged task guard:

1. **Standalone/unattached stock Build:** the observed exact agent denies fail.
2. **Legitimately attached desktop session:** agent denies remain, and attachment
   session grants add another unsupported permission override. Attaching a
   browser is not a route through the existing checks.
3. **Embedded public SDK host:** host embedding/plugin options are supported,
   but inspected docs/declarations do not establish a supported stock-Build
   switch that excludes this built-in browser gate. Extra plugin registration
   is not proof of built-in removal. No eligible embedded host was demonstrated.
4. **Custom/transformed Build or native child:** not eligible under the current
   primary-only, uncustomized Build contract. Removing/reclassifying these
   restrictions or calling a custom agent “default” is not a compatibility fix.

## Supported AGY features, and the specific missing proof

The actual hidden **CLI tabs** of Permissions, Settings and Subagents were read
from official page HTML; App-only Markdown was not treated as CLI proof.

- **Fine-grained CLI denies:** CLI docs explicitly list `execute_url(*)` for
  browser-subagent page opening and `read_url(*)` for URL reading, with
  **Deny > Ask > Allow** precedence. This corrects an App-only ambiguity.
  It does not establish a complete browser-tool/skill denial: no documented
  `skill(browser)` CLI action, exhaustive browser-operation coverage, or
  per-task policy injection/acknowledgement in ACP 1.5.22 was established.
  The documented permission file is global; changing it is outside scope.
  Denying all URL reads would also be broader than OpenCode's browser action.
- **Custom agents / `agy acp --agent`:** officially supported selection and CLI
  workspace agent discovery exist. The linked common schema describes explicit
  tool lists, skills/plugins and MCP configuration, but warns unmapped tool names
  can hang. Missing: exact 1.5.22 tool IDs, fail-closed allowlist enforcement,
  skill discovery/exclusion, descendant/MCP coverage and ACP acknowledgement.
  A list of skills is not demonstrated to be an exclusive deny policy. Changing
  the native tool set also needs a separately approved milestone design.
- **Workspace `PreToolUse` hooks:** official hooks support workspace placement
  and pre-execution control. Missing: fail-closed timeout/error behavior,
  exhaustive browser/skill event coverage (including descendants), precedence
  relative to automatic approvals, and version-bound ACP loading evidence.
  No hook was installed or run; prompt injection is not enforcement.
- **MCP tool filters:** `enabledTools`/`disabledTools` and `mcp(...)` permissions
  constrain MCP tools, not all native browser tools or skill discovery.
- **Skills/rules/prompts:** reusable instructions and resources are not an
  execution-denial mechanism. Print-mode slash-command disabling is not proven
  ACP skill denial.
- **ACP flags / SDK policies:** documented terminal sandbox and process isolation
  flags do not establish browser/skill enforcement. Python SDK policies are not
  automatically policies for the official `agy acp` process. The current launcher
  deliberately uses exactly `["acp"]`; changing it needs separate approval.

AGY's ACP guide explicitly says actions already allowed or denied by its own
rules **do not prompt**. Therefore default-denying received ACP requests, an
OpenCode approval dialog, a mode name, or a no-tools prompt cannot close these
proof gaps. A written verification string cannot manufacture enforcement.

## Smallest recommended next step

**Keep the positive host gate closed and stop implementation/probing.** Reopen
only if the owner supplies or separately commissions one version-bound,
supported per-task mechanism that enforces both agreed browser and skill
semantics without changing user settings, including automatically approved
actions. Review that evidence before approving any guard/launcher change or
isolated fake-only host test. No new runtime/account test is recommended now;
this is not a request to start a rules bridge or generic ACP platform.

## Sources

- OpenCode [permissions](https://opencode.ai/docs/permissions),
  [browser tools](https://opencode.ai/docs/tools#browser),
  [plugin permissions](https://opencode.ai/docs/build/plugins/server/#permissions),
  [agents](https://opencode.ai/docs/agents),
  [Effect SDK](https://opencode.ai/docs/build/sdk/effect).
- Versioned source (read only):
  [permission.ts](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/permission.ts),
  [browser connection](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/plugin-browser/src/connection.ts),
  [browser machine](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/plugin-browser/src/machine.ts),
  [subagent dispatch](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/tool/plugin/subagent.ts),
  [skill dispatch](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/tool/plugin/skill.ts),
  [Build definition](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/plugin/agent.ts).
- AGY [ACP](https://antigravity.google/docs/ide/extensions/acp/),
  [permissions (CLI tab)](https://antigravity.google/docs/permissions/),
  [settings (CLI tab)](https://antigravity.google/docs/settings/),
  [custom agents](https://antigravity.google/docs/subagents/),
  [hooks](https://antigravity.google/docs/hooks/),
  [MCP](https://antigravity.google/docs/mcp/),
  [customization discovery](https://antigravity.google/docs/customization-discovery/),
  [SDK policies](https://antigravity.google/docs/sdk/policies/).
