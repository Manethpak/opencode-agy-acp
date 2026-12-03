import type { LanguageModelV3 } from "@ai-sdk/provider"
import { Model, Provider } from "@opencode/plugin/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"

export const PROVIDER_ID = Provider.ID.make("antigravity")
export const SDK_PACKAGE = "opencode-antigravity-acp/runtime"

export interface DiscoveredModel {
  id: string
  name: string
  efforts: readonly string[]
}

/**
 * Public-API integration seam, deliberately NOT called by the default entrypoint
 * yet. Supply verified account discovery and an ACP-backed adapter first.
 */
export function registerProvider(
  ctx: Pick<Context, "provider" | "aisdk">,
  catalog: readonly DiscoveredModel[],
  createModel: (modelID: string) => LanguageModelV3,
) {
  return Effect.gen(function* () {
    yield* ctx.provider.transform((editor) => {
      editor.add({
        info: {
          ...Provider.Info.empty(PROVIDER_ID),
          name: "Antigravity (ACP, experimental)",
          activation: "enabled",
          // V2 distinguishes AI SDK compatibility adapters from native
          // provider packages. The SDK hook receives the unprefixed name.
          package: `aisdk:${SDK_PACKAGE}`,
        },
        models: catalog.map((model) => ({
          ...Model.Info.default(PROVIDER_ID, Model.ID.make(model.id)),
          name: model.name,
          capabilities: { tools: true, input: ["text"], output: ["text"] },
          cost: [],
          variants: model.efforts.map((effort) => ({
            id: Model.VariantID.make(effort),
            settings: { effort },
          })),
        })),
      })
    })
    yield* ctx.aisdk.hook(
      "sdk",
      (event) =>
        Effect.sync(() => {
          if (event.package !== SDK_PACKAGE) return
          event.sdk = { languageModel: createModel }
        }),
      { providerID: PROVIDER_ID },
    )
  })
}
