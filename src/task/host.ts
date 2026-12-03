import { isAbsolute } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { Agent, type Tool } from "@opencode/plugin/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"

export type TaskHost = Pick<Context, "session" | "agent" | "permission" | "tool">

export class TaskFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** Tool execution identity, never model-supplied cwd/session/agent arguments. */
export async function taskAuthority(
  ctx: TaskHost,
  call: Tool.Context,
  signal: AbortSignal,
  expectedDirectory?: string,
) {
  signal.throwIfAborted()
  if (call.agent !== "build" || call.automation) {
    throw new TaskFailure(
      "unsupported_context",
      "Only interactive default Build calls are supported; Plan, custom agents and automations are not.",
    )
  }
  const session = await Effect.runPromise(ctx.session.get({ sessionID: call.sessionID }), {
    signal,
  })
  if (
    session.id !== call.sessionID ||
    (session.agent !== undefined && session.agent !== call.agent) ||
    session.parentID ||
    session.fork ||
    session.revert ||
    session.permissions?.length
  ) {
    throw new TaskFailure(
      "unsupported_context",
      "Forks, child sessions, reverts, agent changes and session permission overrides are unsupported.",
    )
  }
  const cwd = session.location.directory
  if (!isAbsolute(cwd) || (expectedDirectory !== undefined && cwd !== expectedDirectory)) {
    throw new TaskFailure(
      "unsupported_context",
      "Host session workspace is invalid or changed during delegation.",
    )
  }
  const { data: agent } = await Effect.runPromise(
    ctx.agent.get({ agentID: call.agent, location: { directory: cwd } }),
    { signal },
  )
  const defaults = Agent.Info.default(Agent.ID.make("build"))
  // The public schema's generic default omits the pinned 2.4.3 host's
  // built-in Build question rule. Accept only that exact redundant suffix,
  // not arbitrary rules or restrictions, and keep the remaining baseline exact.
  const nativeBuildPermissions = [
    ...defaults.permissions,
    { action: "question", resource: "*", effect: "allow" },
  ]
  if (
    agent.id !== call.agent ||
    agent.mode !== "primary" ||
    agent.system !== undefined ||
    agent.instructions !== undefined ||
    agent.steps !== undefined ||
    (!isDeepStrictEqual(agent.permissions, defaults.permissions) &&
      !isDeepStrictEqual(agent.permissions, nativeBuildPermissions)) ||
    !isDeepStrictEqual(agent.request, defaults.request)
  ) {
    throw new TaskFailure(
      "unsupported_context",
      "Customized Build instructions, permissions or limits cannot be silently inherited by the AGY worker.",
    )
  }
  return cwd
}

export const TASK_ACTION = "antigravity.task"
export const TASK_PERMISSION_ACTION = "antigravity.task.acp"

export function taskApproval(
  ctx: TaskHost,
  call: Tool.Context,
  action: string,
  resource: string,
  metadata: Record<string, unknown>,
  signal: AbortSignal,
) {
  return Effect.runPromise(
    ctx.permission.assert({
      sessionID: call.sessionID,
      agent: call.agent,
      source: { type: "tool", messageID: call.messageID, id: call.id },
      action,
      resources: [resource],
      save: [],
      metadata,
    }),
    { signal },
  )
}
