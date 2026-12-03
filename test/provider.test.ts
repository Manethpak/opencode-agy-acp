import assert from "node:assert/strict"
import test from "node:test"
import type { LanguageModelV3 } from "@ai-sdk/provider"
import type { AISDKHooks } from "@opencode/plugin/effect/aisdk"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { ProviderEditor } from "@opencode/plugin/effect/provider"
import { Effect } from "effect"
import { PROVIDER_ID, SDK_PACKAGE, registerProvider } from "../src/provider/register.js"

test("the public provider seam registers account models and an isolated SDK factory", async () => {
  type Inventory = Parameters<ProviderEditor["add"]>[0]
  const inventories: Inventory[] = []
  let sdkHook: ((event: AISDKHooks["sdk"]) => Effect.Effect<void>) | undefined
  let filter: { providerID?: string } | undefined
  // Minimal test double; production code imports only public plugin interfaces.
  const ctx = {
    provider: {
      transform: (callback: (editor: Pick<ProviderEditor, "add">) => void) =>
        Effect.sync(() => {
          callback({ add: (inventory) => inventories.push(inventory) })
          return { dispose: Effect.void }
        }),
    },
    aisdk: {
      hook: (
        name: string,
        callback: (event: AISDKHooks["sdk"]) => Effect.Effect<void>,
        options: { providerID?: string },
      ) =>
        Effect.sync(() => {
          assert.equal(name, "sdk")
          sdkHook = callback
          filter = options
          return { dispose: Effect.void }
        }),
    },
  } as unknown as Pick<Context, "provider" | "aisdk">

  const requested: string[] = []
  await Effect.runPromise(
    Effect.scoped(
      registerProvider(
        ctx,
        [{ id: "account-model", name: "Account Model", efforts: ["low", "high"] }],
        (modelID) => {
          requested.push(modelID)
          // Factory spy only; the executable adapter is tested in adapter.test.ts.
          return { modelId: modelID } as LanguageModelV3
        },
      ),
    ),
  )
  assert.deepEqual(filter, { providerID: PROVIDER_ID })
  const inventory = inventories[0]!
  assert.equal(inventory.info.package, `aisdk:${SDK_PACKAGE}`)
  assert.deepEqual(
    inventory.models[0]?.variants.map((variant) => variant.id),
    ["low", "high"],
  )
  assert.deepEqual(inventory.models[0]?.cost, [])
  assert.ok(sdkHook)
  const event: AISDKHooks["sdk"] = {
    model: inventory.models[0]!,
    package: SDK_PACKAGE,
    options: {},
  }
  await Effect.runPromise(sdkHook(event))
  event.sdk.languageModel("account-model")
  assert.deepEqual(requested, ["account-model"])

  const otherEvent: AISDKHooks["sdk"] = { ...event, package: "another-provider", sdk: undefined }
  await Effect.runPromise(sdkHook(otherEvent))
  assert.equal(otherEvent.sdk, undefined)
})
