import assert from "node:assert/strict"
import { resolve } from "node:path"
import type { LanguageModelV3 } from "@ai-sdk/provider"
import { Agent, Model, Provider } from "@opencode/plugin/effect"
import type { AISDKHooks } from "@opencode/plugin/effect/aisdk"
import type { PermissionEvaluation } from "@opencode/plugin/effect/permission"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { ProviderEditor } from "@opencode/plugin/effect/provider"
import type { SessionHooks, SessionModelRequest } from "@opencode/plugin/effect/session"
import { Effect } from "effect"
import { PROVIDER_ID, SDK_PACKAGE } from "../../src/provider/register.js"

type Callback = (event: never) => Effect.Effect<void>

/**
 * Public contract test double, NOT an OpenCode server. No private Core service,
 * host config, credentials, or real model is involved.
 */
export function mockHost() {
  const sessionHooks = new Map<string, Callback>()
  const permissionHooks = new Map<string, Callback>()
  const inventories: Parameters<ProviderEditor["add"]>[0][] = []
  const sdkHooks: ((event: AISDKHooks["sdk"]) => Effect.Effect<void>)[] = []
  const state = {
    directory: resolve("."),
    agent: Agent.Info.default(Agent.ID.make("build")) as Agent.Info,
    permissions: [] as unknown[],
    fork: undefined as unknown,
    parentID: undefined as unknown,
    revert: undefined as unknown,
    decision: "allow" as "allow" | "reject" | "deny" | "wait",
    assertions: [] as unknown[],
    evaluations: [] as PermissionEvaluation[],
    onAssert: undefined as (() => void) | undefined,
  }
  const register = (map: Map<string, Callback>) => (name: string, callback: Callback) =>
    Effect.sync(() => {
      map.set(name, callback)
      return {
        dispose: Effect.sync(() => {
          map.delete(name)
        }),
      }
    })
  const ctx = {
    location: { directory: resolve("plugin-location-not-the-session") },
    provider: {
      transform: (callback: (editor: Pick<ProviderEditor, "add">) => void) =>
        Effect.sync(() => {
          callback({ add: (inventory) => inventories.push(inventory) })
          return { dispose: Effect.void }
        }),
    },
    aisdk: {
      hook: (_name: string, callback: (event: AISDKHooks["sdk"]) => Effect.Effect<void>) =>
        Effect.sync(() => {
          sdkHooks.push(callback)
          return { dispose: Effect.void }
        }),
    },
    session: {
      hook: register(sessionHooks),
      get: ({ sessionID }: { sessionID: string }) =>
        Effect.sync(() => ({
          id: sessionID,
          location: { directory: state.directory },
          permissions: state.permissions,
          fork: state.fork,
          parentID: state.parentID,
          revert: state.revert,
        })),
    },
    agent: { get: () => Effect.sync(() => ({ data: state.agent })) },
    permission: {
      hook: register(permissionHooks),
      assert: (input: PermissionEvaluation) =>
        Effect.gen(function* () {
          state.assertions.push(input)
          state.onAssert?.()
          const event: PermissionEvaluation = {
            ...input,
            effect: state.decision === "deny" ? "deny" : "allow",
          }
          const hook = permissionHooks.get("evaluate")
          if (hook) yield* hook(event as never)
          state.evaluations.push(event)
          if (event.effect === "deny" || state.decision === "reject") {
            return yield* Effect.fail(new Error("Host denied or rejected"))
          }
          if (state.decision === "wait") return yield* Effect.never
        }),
    },
  } as unknown as Context

  return {
    ctx,
    state,
    inventories,
    sessionHooks,
    async hook<Name extends keyof SessionHooks>(name: Name, event: SessionHooks[Name]) {
      const hook = sessionHooks.get(name)
      assert.ok(hook, `Expected ${name} hook`)
      await Effect.runPromise(hook(event as never))
    },
    async request(overrides: Partial<SessionModelRequest> = {}) {
      const event: SessionModelRequest = {
        sessionID: "session-a" as SessionModelRequest["sessionID"],
        agent: Agent.ID.make("build"),
        model: { providerID: PROVIDER_ID, id: Model.ID.make("real-fixture-model") },
        kind: "primary",
        headers: {},
        ...overrides,
      }
      await this.hook("model.request", event)
      return event.headers
    },
    async model(modelID = "real-fixture-model"): Promise<LanguageModelV3> {
      const inventory = inventories[0]!
      const event: AISDKHooks["sdk"] = {
        package: SDK_PACKAGE,
        options: {},
        model: { ...inventory.models[0]!, id: Model.ID.make(modelID) },
      }
      for (const hook of sdkHooks) await Effect.runPromise(hook(event))
      assert.ok(event.sdk)
      return event.sdk.languageModel(modelID) as LanguageModelV3
    },
    providerID: Provider.ID.make("antigravity"),
  }
}
