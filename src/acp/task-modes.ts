import type * as acp from "@agentclientprotocol/sdk"
import { assertInitialMode, assertModeRuntime, requireModeContract } from "./modes.js"

/**
 * Task-only, fixed-mode verification. No mode name is intrinsically safe.
 * A real-runtime attestation must account for AGY's permission/settings overrides.
 * The project supplies fixture contracts only, not a verified AGY contract.
 */
export interface TaskModeContract {
  readonly agent: { readonly name: string; readonly version: string }
  readonly expectedModeID: string
  readonly verification: string
  readonly representation:
    { readonly type: "legacy" } | { readonly type: "config"; readonly configID: string }
}

export class TaskModeError extends Error {}

export function requireTaskModeContract(contract: TaskModeContract): TaskModeContract {
  try {
    const common = requireModeContract(contract)
    if (
      contract.representation?.type !== "legacy" &&
      (contract.representation?.type !== "config" ||
        typeof contract.representation.configID !== "string" ||
        !contract.representation.configID.trim())
    ) {
      throw new Error("Missing task mode representation")
    }
    return Object.freeze({
      ...common,
      representation: Object.freeze({ ...contract.representation }),
    })
  } catch {
    throw new TaskModeError(
      "Task requires an explicit runtime/version and verified fixed-mode contract",
    )
  }
}

export function assertTaskRuntime(
  initialization: acp.InitializeResponse,
  contract: TaskModeContract,
) {
  try {
    assertModeRuntime(initialization, contract)
  } catch {
    throw new TaskModeError("Task runtime identity/version does not match its mode verification")
  }
}

export function assertTaskMode(
  session: Pick<acp.NewSessionResponse, "modes" | "configOptions">,
  configOptions: readonly acp.SessionConfigOption[],
  contract: TaskModeContract,
) {
  try {
    if (new Set(configOptions.map((option) => option.id)).size !== configOptions.length) {
      throw new Error("Duplicate config IDs")
    }
    if (contract.representation.type === "legacy") {
      assertInitialMode({ ...session, configOptions: [...configOptions] }, contract)
      return
    }
    const id = contract.representation.configID
    const modes = configOptions.filter((option) => option.id === id || option.category === "mode")
    const mode = modes[0]
    if (modes.length !== 1 || !mode || mode.id !== id || mode.type !== "select") {
      throw new Error("Missing or ambiguous verified mode selector")
    }
    const values = mode.options.flatMap((option) => ("group" in option ? option.options : [option]))
    const ids = values.map((option) => option.value)
    if (
      values.length === 0 ||
      values.some((option) => !option.value.trim() || !option.name.trim()) ||
      new Set(ids).size !== ids.length ||
      !ids.includes(mode.currentValue) ||
      mode.currentValue !== contract.expectedModeID
    ) {
      throw new Error("Invalid or different current mode")
    }
    // ACP prefers configOptions when both representations are supplied. Do not
    // infer any equivalence between the legacy and config mode IDs.
  } catch {
    throw new TaskModeError(
      "Task mode is absent, ambiguous, changed, or not the explicitly verified mode",
    )
  }
}
