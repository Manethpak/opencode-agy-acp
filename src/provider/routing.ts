import { randomUUID } from "node:crypto"
import { isAbsolute } from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { LanguageModelV3CallOptions } from "@ai-sdk/provider"
import { Agent } from "@opencode/plugin/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionModelRequest } from "@opencode/plugin/effect/session"
import { Effect } from "effect"
import { PROVIDER_ID } from "./register.js"

export const ROUTE_HEADER = "x-opencode-antigravity-request"

export interface Route extends SessionModelRequest {
  cwd: string
}

/**
 * A one-use request ticket, not a global "current session" or last-used directory.
 * Cached SDK/model factories never capture one session's identity.
 */
export class SessionRouter {
  readonly #pending = new Map<string, { event: SessionModelRequest; expires: number }>()

  constructor(private readonly ctx: Pick<Context, "session" | "agent">) {}

  register() {
    return this.ctx.session.hook(
      "model.request",
      (event) =>
        Effect.sync(() => {
          const now = Date.now()
          for (const [ticket, entry] of this.#pending) {
            if (entry.expires <= now) this.#pending.delete(ticket)
          }
          for (const key of Object.keys(event.headers)) {
            if (key.toLowerCase() === ROUTE_HEADER) delete event.headers[key]
          }
          // A missing ticket is an explicit dispatch failure, never a guessed route.
          if (this.#pending.size >= 256) return
          const ticket = randomUUID()
          this.#pending.set(ticket, {
            event: { ...event, model: { ...event.model }, headers: {} },
            expires: now + 60_000,
          })
          event.headers[ROUTE_HEADER] = ticket
        }),
      { providerID: PROVIDER_ID },
    )
  }

  async claim(
    options: LanguageModelV3CallOptions,
    modelID: string,
    signal: AbortSignal,
  ): Promise<Route> {
    const tickets = Object.entries(options.headers ?? {}).filter(
      ([key]) => key.toLowerCase() === ROUTE_HEADER,
    )
    const ticket = tickets.length === 1 ? tickets[0]?.[1] : undefined
    const pending = ticket ? this.#pending.get(ticket) : undefined
    if (ticket) this.#pending.delete(ticket)
    if (!pending || pending.expires <= Date.now()) {
      throw new Error("Missing, expired, or already consumed OpenCode request route")
    }
    const event = pending.event
    if (
      event.model.providerID !== PROVIDER_ID ||
      event.model.id !== modelID ||
      event.model.variant
    ) {
      throw new Error("ACP request model/variant does not match its verified route")
    }
    if (event.kind !== "primary") {
      throw new Error(`ACP does not support auxiliary ${event.kind} requests`)
    }
    if (event.agent !== "build") {
      throw new Error(
        "ACP supports only the default build agent; Plan/custom agents are unsupported",
      )
    }
    const session = await Effect.runPromise(this.ctx.session.get({ sessionID: event.sessionID }), {
      signal,
    })
    if (
      session.id !== event.sessionID ||
      session.fork ||
      session.parentID ||
      session.revert ||
      session.permissions?.length
    ) {
      throw new Error(
        "ACP does not support forks, subagents, reverts, or session permission overrides",
      )
    }
    const cwd = session.location.directory
    if (!isAbsolute(cwd)) throw new Error("Session directory must be an absolute path")
    const { data: agent } = await Effect.runPromise(
      this.ctx.agent.get({ agentID: event.agent, location: { directory: cwd } }),
      { signal },
    )
    const defaults = Agent.Info.default(Agent.ID.make("build"))
    if (
      agent.id !== event.agent ||
      agent.system !== undefined ||
      agent.instructions !== undefined ||
      agent.steps !== undefined ||
      agent.mode !== "primary" ||
      !isDeepStrictEqual(agent.permissions, defaults.permissions) ||
      !isDeepStrictEqual(agent.request, defaults.request)
    ) {
      throw new Error("ACP cannot silently ignore customized build-agent constraints")
    }
    return { ...event, cwd }
  }

  clear() {
    this.#pending.clear()
  }
}
