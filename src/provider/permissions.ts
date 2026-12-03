import type * as acp from "@agentclientprotocol/sdk"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionModelRequest } from "@opencode/plugin/effect/session"
import { Effect } from "effect"
import { denyPermission } from "../acp/session.js"

export const PERMISSION_ACTION = "antigravity.acp"

/**
 * Every ACP approval is once-only. Do not translate a host "allow" into AGY's
 * allow_always, infer command/path rules from free-form rawInput, or save broad
 * rules. AGY-side already-allowed operations do not pass through this bridge.
 */
export function permissionBridge(
  ctx: Pick<Context, "permission">,
  route: Pick<SessionModelRequest, "sessionID" | "agent">,
  cwd: string,
) {
  return async (
    request: acp.RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<acp.RequestPermissionResponse> => {
    const once = request.options.filter((option) => option.kind === "allow_once")
    const ids = request.options.map((option) => option.optionId)
    if (
      signal.aborted ||
      !request.toolCall.toolCallId.trim() ||
      once.length !== 1 ||
      ids.some((id) => !id.trim()) ||
      new Set(ids).size !== ids.length
    ) {
      return denyPermission()
    }
    try {
      await Effect.runPromise(
        ctx.permission.assert({
          sessionID: route.sessionID,
          agent: route.agent,
          action: PERMISSION_ACTION,
          resources: [`tool:${request.toolCall.toolCallId}`],
          save: [],
          metadata: { cwd, acpSessionID: request.sessionId, toolCall: request.toolCall },
        }),
        { signal },
      )
      signal.throwIfAborted()
      return { outcome: { outcome: "selected", optionId: once[0]!.optionId } }
    } catch {
      const reject = request.options.filter((option) => option.kind === "reject_once")
      return !signal.aborted && reject.length === 1
        ? { outcome: { outcome: "selected", optionId: reject[0]!.optionId } }
        : denyPermission()
    }
  }
}

/** Generic build-agent wildcard allow must never silently approve external tools. */
export function registerPermissionPolicy(ctx: Pick<Context, "permission">) {
  return ctx.permission.hook("evaluate", (event) =>
    Effect.sync(() => {
      if (event.action === PERMISSION_ACTION && event.effect === "allow") event.effect = "ask"
    }),
  )
}
