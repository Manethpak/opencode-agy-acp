# Contributor / agent instructions

## Scope

This is an experimental OpenCode V2 AGY task-delegation plugin. Read
`README.md`, `docs/architecture.md`, and `docs/research.md` before implementing.
The approved direction is a standalone `agy_task` tool invoked by a separate
primary model. Preserve the old provider experiment, disabled; do not expand it.
Work in bounded milestones; do not expand into a fork or generic ACP platform
without agreement.

## Non-negotiable constraints

- Execute only the unmodified official `agy acp` runtime through supported ACP.
- Never extract, copy, log, or directly use AGY OAuth tokens.
- AGY is a standalone task worker with its own tools and agent loop, not a raw
  model backend. Task prompts are explicit delegated requests, not replacements
  for inherited OpenCode system instructions. Native-tool retention is this
  milestone's design constraint, not a proven legal requirement.
- Use public `@opencode/plugin` APIs; no private OpenCode Core imports.
- Default-deny permissions; never add skip-permission flags.
- Do not claim a sandbox merely because ACP host capabilities are disabled.
- Never claim fake-agent tests establish real OpenCode/AGY integration.
- No fabricated model catalog or placeholder picker entries.
- Keep the default plugin inert and the old provider disabled. Task registration
  is an explicit local opt-in seam; fake tests do not authorize real activation.
- Fresh ACP process/session per task; no resume, forks or persistent follow-up.
- Require verified runtime/version-bound task modes and live acknowledged model
  selection. Task config-mode support must not weaken the provider's legacy guard.
- Actual-host fixtures require isolated config/data/workspaces and fake providers.
  The standalone 2.4.3 Build's browser deny rules are real restrictions: never
  remove or ignore them just to obtain a passing delegation test.
- Do not edit the user's OpenCode config or perform login automatically.
- Do not publish, push, create a remote, or choose a public license unasked.

## Development

Node 24+, npm, strict TypeScript, ESM `.js` import specifiers.
Run `npm run check` and `npm run format:check` after changes.
Pin OpenCode/Effect to compatible host versions. Do not bundle Effect.
Never use `npm audit fix --force` or broad dependency overrides to hide SDK
compatibility/security problems.

Real-account tests require an installed/authenticated official CLI, explicit
approval for prompts, and a disposable workspace. Do not commit probe output.
Record proven project decisions and hard-won API caveats in the matching docs.
