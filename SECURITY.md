# Security boundaries

## Runtime and permissions

Only launch the official CLI with `["acp"]`, without a shell. Authentication
and credentials belong to the official runtime. Do not expose an inference
proxy, share accounts, or extract tokens.

The ACP client advertises no filesystem/terminal services and denies permission
requests unless a caller supplies a host-policy callback. This is not an
operating-system sandbox and cannot revoke AGY's own configured permissions.
Use disposable workspaces when explicitly testing prompts.

The task tool has a public-contract-tested permission bridge, not real-host
verification. Every delegation requires host approval; incoming ACP requests
are denied by default. Explicit `permissions: "ask"` permits only an offered
`allow_once` after host assertion; generic allow becomes ask, deny remains deny,
and no rules are saved. AGY's own automatic approvals may never reach this bridge.
The default plugin enables neither the tool nor the historical provider.
Prompt cancellation is cooperative until the deadline, followed by direct-child
termination/escalation and reaping; the worker may already have performed side
effects. This does not prove containment or termination of every descendant.

The task workspace comes from the invoking host session, never a tool argument
or plugin-directory fallback. Unsupported Plan/custom agents, forks, child
sessions, automations and session overrides fail rather than assuming inherited
restrictions. Explicit task constraints are instructions, not a sandbox or a
replacement system prompt. Workspace/agent checks run at admission, immediately
before prompting and before/after bridged permission approval; there is no claim
of continuously enforcing arbitrary parent instructions or AGY internal actions.

No persistent prompt logs or credential files are created by this code.
The probe prints metadata and replies to its terminal, so review output before
sharing it. Stderr from AGY is drained without logging.

## Dependency caveat

At scaffold creation, `npm audit --omit=dev` reported no findings for this
package's production dependency graph. Full `npm audit` reported 20 findings
(16 moderate, 1 high, 3 critical) in the development/OpenCode SDK dependency
tree, including transitive `@opencode/util` tooling. The pinned
`@opencode/plugin@2.4.3` chain had findings without a reported automatic fix.

This does not establish that those advisories are exploitable through this
scaffold, and a production-only audit does not assess the host OpenCode
installation. Do not claim the entire toolchain is vulnerability-free.
Recheck before release and resolve upstream compatibility intentionally rather
than forcing incompatible versions into the host SDK.
