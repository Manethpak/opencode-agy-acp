import type * as acp from "@agentclientprotocol/sdk"

/**
 * Explicit caller-supplied verification for a single legacy ACP mode.
 * `verification` must identify the runtime/version and checked mode semantics;
 * it is an auditable attestation, not something an ID/name can prove.
 * No official AGY mode contract has been verified or provided by this project.
 */
export interface AcpModeContract {
  readonly agent: { readonly name: string; readonly version: string }
  readonly expectedModeID: string
  readonly verification: string
}

export function requireModeContract(contract: AcpModeContract | undefined): AcpModeContract {
  if (
    !contract ||
    typeof contract.agent?.name !== "string" ||
    !contract.agent.name.trim() ||
    typeof contract.agent.version !== "string" ||
    !contract.agent.version.trim() ||
    typeof contract.expectedModeID !== "string" ||
    !contract.expectedModeID.trim() ||
    typeof contract.verification !== "string" ||
    !contract.verification.trim()
  ) {
    throw new Error(
      "ACP requires an explicit expected mode ID, agent version and mode-semantics verification",
    )
  }
  return Object.freeze({
    agent: Object.freeze({ ...contract.agent }),
    expectedModeID: contract.expectedModeID,
    verification: contract.verification,
  })
}

export function assertModeRuntime(
  initialization: acp.InitializeResponse,
  contract: AcpModeContract,
) {
  if (
    initialization.agentInfo?.name !== contract.agent.name ||
    initialization.agentInfo?.version !== contract.agent.version
  ) {
    throw new Error("ACP agent identity/version does not match the mode-semantics verification")
  }
}

export function assertNoModeConfig(options: readonly acp.SessionConfigOption[]) {
  if (options.some((option) => option.category === "mode")) {
    throw new Error("ACP config-option modes are unsupported by the legacy-mode contract")
  }
}

/**
 * M1 supports only an advertised legacy `modes` state with one uniquely
 * identified current mode equal to the explicitly verified expected ID.
 * Missing state is not proof that no mode/restriction exists. Friendly labels
 * never authorize a mode. Config-option modes need a different verified
 * representation contract and are rejected rather than equated with modes.
 */
export function assertInitialMode(
  session: Pick<acp.NewSessionResponse, "modes" | "configOptions">,
  contract: AcpModeContract,
) {
  const modes = session.modes
  if (
    !modes ||
    typeof modes.currentModeId !== "string" ||
    !modes.currentModeId.trim() ||
    !Array.isArray(modes.availableModes) ||
    modes.availableModes.length === 0
  ) {
    throw new Error("ACP initial mode state is absent or malformed")
  }
  const ids = new Set<string>()
  for (const mode of modes.availableModes) {
    if (
      !mode ||
      typeof mode.id !== "string" ||
      !mode.id.trim() ||
      typeof mode.name !== "string" ||
      ids.has(mode.id)
    ) {
      throw new Error("ACP initial available modes are malformed or ambiguous")
    }
    ids.add(mode.id)
  }
  if (!ids.has(modes.currentModeId)) {
    throw new Error("ACP initial current mode is not uniquely advertised")
  }
  if (modes.currentModeId !== contract.expectedModeID) {
    throw new Error("ACP initial current mode does not match the explicitly verified expected mode")
  }
  assertNoModeConfig(session.configOptions ?? [])
}
