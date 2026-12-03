import type * as acp from "@agentclientprotocol/sdk"
import type { AcpSession } from "../acp/session.js"
import type { DiscoveredModel } from "./register.js"

export interface Catalog {
  configID: string
  currentModel: string
  models: readonly DiscoveredModel[]
}

/**
 * No fallback IDs, suffix inference, unstable `models` fields, or account dumps.
 * Categories are optional UX metadata: callers can supply a verified selector ID.
 */
export function discoverModels(
  options: readonly acp.SessionConfigOption[],
  configID?: string,
): Catalog {
  const matches = options.filter((option) =>
    configID === undefined ? option.category === "model" : option.id === configID,
  )
  const selector = matches[0]
  if (matches.length !== 1 || !selector || selector.type !== "select") {
    throw new Error("ACP needs one unambiguous model select option (or a verified config ID)")
  }
  const values = selector.options.flatMap((option) =>
    "group" in option ? option.options : [option],
  )
  const ids = new Set<string>()
  for (const option of values) {
    if (!option.value.trim() || !option.name.trim() || ids.has(option.value)) {
      throw new Error("ACP model selector contains empty or duplicate values")
    }
    ids.add(option.value)
  }
  if (!selector.id.trim() || !ids.has(selector.currentValue)) {
    throw new Error("ACP model selector has no valid current model")
  }
  return {
    configID: selector.id,
    currentModel: selector.currentValue,
    // Thinking options can depend on the selected model. M1 does not invent a
    // model × effort cross product from a single session's selectors.
    models: values.map((option) => ({ id: option.value, name: option.name, efforts: [] })),
  }
}

export async function selectModel(
  session: AcpSession,
  modelID: string,
  configID?: string,
  signal?: AbortSignal,
) {
  let catalog = discoverModels(session.configOptions, configID)
  if (!catalog.models.some((model) => model.id === modelID)) {
    throw new Error("Selected model is absent from this live ACP session's inventory")
  }
  if (catalog.currentModel !== modelID) {
    await session.setConfigOption(catalog.configID, modelID, signal)
    catalog = discoverModels(session.configOptions, catalog.configID)
  }
  if (catalog.currentModel !== modelID) throw new Error("ACP did not select the requested model")
  return catalog.configID
}
