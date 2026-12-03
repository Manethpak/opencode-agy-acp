import { isAbsolute } from "node:path"
import * as acp from "@agentclientprotocol/sdk"
import {
  assertInitialMode,
  assertModeRuntime,
  assertNoModeConfig,
  requireModeContract,
  type AcpModeContract,
} from "./modes.js"
import {
  assertTaskMode,
  assertTaskRuntime,
  requireTaskModeContract,
  TaskModeError,
  type TaskModeContract,
} from "./task-modes.js"

export interface ConnectOptions {
  cwd: string
  signal?: AbortSignal
  handshakeTimeoutMs?: number
  cancellationTimeoutMs?: number
  /** Append host instructions only when the agent advertises the stable capability. */
  systemPrompt?: string
  /** Provider requests require this; generic metadata/probe connections need not. */
  modeContract?: AcpModeContract
  /** Separate task-only contract. Never relaxes the provider's legacy guard. */
  taskModeContract?: TaskModeContract
  /** Ordered session-scoped updates, including while idle; throwing closes ACP. */
  onSessionUpdate?: (update: acp.SessionUpdate) => void
  /** Omitted means deny. The caller must bridge to its host's permission policy. */
  requestPermission?: (
    request: acp.RequestPermissionRequest,
    signal: AbortSignal,
  ) => Promise<acp.RequestPermissionResponse>
}

export interface PromptOptions {
  signal?: AbortSignal
  /** Runs synchronously to preserve notification ordering before the final response. */
  onUpdate?: (update: acp.SessionUpdate) => void
}

export interface AcpSession {
  readonly signal: AbortSignal
  readonly initialization: acp.InitializeResponse
  readonly session: acp.NewSessionResponse
  readonly configOptions: readonly acp.SessionConfigOption[]
  setConfigOption(configID: string, value: string, signal?: AbortSignal): Promise<void>
  prompt(text: string, options?: PromptOptions): Promise<acp.PromptResponse>
  close(reason?: unknown): void
}

export function denyPermission(): acp.RequestPermissionResponse {
  return { outcome: { outcome: "cancelled" } }
}

/**
 * One connection and one conversation. No authentication, filesystem, terminal,
 * or model-proxy capabilities are implemented or advertised here.
 */
export async function connectSession(
  stream: acp.Stream,
  options: ConnectOptions,
): Promise<AcpSession> {
  if (!isAbsolute(options.cwd)) throw new Error("ACP cwd must be an absolute path")
  const handshakeTimeoutMs = positiveTimeout(options.handshakeTimeoutMs ?? 10_000)
  const cancellationTimeoutMs = positiveTimeout(options.cancellationTimeoutMs ?? 2_000)
  options.signal?.throwIfAborted()
  const modeContract = options.modeContract ? requireModeContract(options.modeContract) : undefined
  if (modeContract && options.taskModeContract) {
    throw new Error("Provider and task mode contracts are mutually exclusive")
  }
  const taskMode = options.taskModeContract
    ? requireTaskModeContract(options.taskModeContract)
    : undefined

  let sessionID: string | undefined
  let initialSession: acp.NewSessionResponse | undefined
  let configOptions: acp.SessionConfigOption[] = []
  const earlyModeUpdates = new Set<string>()
  let turn: { signal?: AbortSignal; onUpdate?: PromptOptions["onUpdate"] } | undefined
  const connection = acp
    .client({ name: "opencode-antigravity-acp" })
    .onRequest(acp.methods.client.session.requestPermission, async ({ params, signal }) => {
      if (
        !turn ||
        params.sessionId !== sessionID ||
        turn.signal?.aborted ||
        connection.signal.aborted
      ) {
        return denyPermission()
      }
      if (!options.requestPermission) return denyPermission()
      const permissionSignal = AbortSignal.any(
        [signal, connection.signal, turn.signal].filter((item) => item !== undefined),
      )
      try {
        const result = await options.requestPermission(params, permissionSignal)
        if (permissionSignal.aborted) return denyPermission()
        const outcome = result.outcome
        if (
          outcome.outcome === "selected" &&
          !params.options.some((option) => option.optionId === outcome.optionId)
        ) {
          return denyPermission()
        }
        return result
      } catch {
        // A failed or rejected host permission check must never become an approval.
        return denyPermission()
      }
    })
    .onNotification(acp.methods.client.session.update, ({ params }) => {
      if (taskMode && sessionID === undefined) {
        if (
          params.update.sessionUpdate === "current_mode_update" ||
          params.update.sessionUpdate === "config_option_update"
        ) {
          earlyModeUpdates.add(params.sessionId)
          if (earlyModeUpdates.size > 64)
            connection.close(new TaskModeError("Too many early updates"))
        }
        return
      }
      if (taskMode && params.sessionId === sessionID) {
        try {
          if (params.update.sessionUpdate === "current_mode_update") {
            throw new TaskModeError(
              "Task does not support mode transitions, including legacy notifications",
            )
          }
          if (params.update.sessionUpdate === "config_option_update") {
            assertTaskMode(initialSession!, params.update.configOptions, taskMode)
          }
        } catch (error) {
          connection.close(error)
          return
        }
      }
      if (modeContract && params.update.sessionUpdate === "current_mode_update") {
        // Never drop a mode notification merely because no prompt is active or
        // session/new has not returned its ID yet. Even same-ID updates fail
        // closed: M1 supports an immutable verified mode, not transitions.
        if (sessionID === undefined) {
          earlyModeUpdates.add(params.sessionId)
          if (earlyModeUpdates.size > 64)
            connection.close(new Error("Too many early ACP mode updates"))
        } else if (params.sessionId === sessionID) {
          connection.close(new Error("ACP mode updates are unsupported by the fixed-mode contract"))
        }
        return
      }
      if (
        modeContract &&
        params.update.sessionUpdate === "config_option_update" &&
        params.update.configOptions.some((option) => option.category === "mode")
      ) {
        if (sessionID === undefined) {
          earlyModeUpdates.add(params.sessionId)
          if (earlyModeUpdates.size > 64)
            connection.close(new Error("Too many early ACP mode updates"))
        } else if (params.sessionId === sessionID) {
          connection.close(new Error("ACP config-option mode updates are unsupported"))
        }
        return
      }
      if (params.sessionId !== sessionID) return
      if (params.update.sessionUpdate === "config_option_update") {
        configOptions = params.update.configOptions
      }
      try {
        options.onSessionUpdate?.(params.update)
        if (!turn) return
        turn.onUpdate?.(params.update)
      } catch (error) {
        connection.close(error)
      }
    })
    .connect(stream)

  const handshakeSignal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(handshakeTimeoutMs)])
    : AbortSignal.timeout(handshakeTimeoutMs)
  const requestOptions = {
    cancellationSignal: handshakeSignal,
    stopWaitingOnCancel: true,
  }

  try {
    const initialization = await connection.agent.request(
      acp.methods.agent.initialize,
      {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientInfo: { name: "opencode-antigravity-acp", version: "0.0.1" },
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
      },
      requestOptions,
    )
    if (initialization.protocolVersion !== acp.PROTOCOL_VERSION) {
      throw new Error(`Unsupported ACP protocol version: ${initialization.protocolVersion}`)
    }
    if (
      options.systemPrompt &&
      !initialization.agentCapabilities?.sessionCapabilities?.systemPrompt
    ) {
      throw new Error("ACP agent does not advertise systemPrompt append support")
    }
    if (modeContract) assertModeRuntime(initialization, modeContract)
    if (taskMode) assertTaskRuntime(initialization, taskMode)
    const session = await connection.agent.request(
      acp.methods.agent.session.new,
      {
        cwd: options.cwd,
        mcpServers: [],
        ...(options.systemPrompt
          ? {
              systemPrompt: {
                mode: "append",
                content: [{ type: "text", text: options.systemPrompt }],
              },
            }
          : {}),
      },
      requestOptions,
    )
    sessionID = session.sessionId
    initialSession = session
    configOptions = session.configOptions ?? []
    if (modeContract) {
      assertInitialMode(session, modeContract)
      if (earlyModeUpdates.has(sessionID)) {
        throw new Error("ACP mode update arrived before initial session mode verification")
      }
    }
    if (taskMode) {
      assertTaskMode(session, configOptions, taskMode)
      if (earlyModeUpdates.has(sessionID)) {
        throw new TaskModeError("Task configuration changed before initial verification")
      }
    }
    earlyModeUpdates.clear()

    return {
      signal: connection.signal,
      initialization,
      session,
      get configOptions() {
        return structuredClone(configOptions)
      },
      close: (reason) => connection.close(reason),
      async setConfigOption(configID, value, signal) {
        if (turn) throw new Error("Cannot configure a running ACP turn")
        connection.signal.throwIfAborted()
        signal?.throwIfAborted()
        const result = await connection.agent
          .request(
            acp.methods.agent.session.setConfigOption,
            { sessionId: session.sessionId, configId: configID, value },
            {
              cancellationSignal: AbortSignal.any(
                [connection.signal, signal, AbortSignal.timeout(handshakeTimeoutMs)].filter(
                  (item) => item !== undefined,
                ),
              ),
              stopWaitingOnCancel: true,
            },
          )
          .catch((error: unknown) => {
            // A fixed-mode guard can close the connection while configuration is
            // pending. Preserve that rejection rather than ACP's generic request
            // cancellation wrapper.
            if (connection.signal.aborted) throw connection.signal.reason
            throw error
          })
        configOptions = result.configOptions
        if (taskMode) {
          try {
            assertTaskMode(session, configOptions, taskMode)
          } catch (error) {
            connection.close(error)
            throw error
          }
        }
        if (modeContract) {
          try {
            assertNoModeConfig(configOptions)
          } catch (error) {
            connection.close(error)
            throw error
          }
        }
      },
      async prompt(text, promptOptions = {}) {
        if (turn) throw new Error("An ACP prompt is already running in this session")
        if (!text.trim()) throw new Error("ACP prompt must not be empty")
        connection.signal.throwIfAborted()
        promptOptions.signal?.throwIfAborted()
        if (modeContract) assertNoModeConfig(configOptions)
        if (taskMode) assertTaskMode(session, configOptions, taskMode)
        turn = promptOptions
        let cancellationTimer: ReturnType<typeof setTimeout> | undefined
        const cancel = () => {
          // session/cancel is an ACP notification, not a shell signal or a raw
          // JSON-RPC request cancellation. Give the agent time to acknowledge it.
          cancellationTimer = setTimeout(() => {
            connection.close(new Error("ACP agent did not acknowledge cancellation"))
          }, cancellationTimeoutMs)
          void connection.agent
            .notify(acp.methods.agent.session.cancel, { sessionId: session.sessionId })
            .catch((error: unknown) => connection.close(error))
        }
        promptOptions.signal?.addEventListener("abort", cancel, { once: true })
        try {
          const response = await connection.agent.request(acp.methods.agent.session.prompt, {
            sessionId: session.sessionId,
            prompt: [{ type: "text", text }],
          })
          promptOptions.signal?.throwIfAborted()
          return response
        } catch (error) {
          promptOptions.signal?.throwIfAborted()
          if (connection.signal.aborted) throw connection.signal.reason
          throw error
        } finally {
          clearTimeout(cancellationTimer)
          promptOptions.signal?.removeEventListener("abort", cancel)
          turn = undefined
        }
      },
    }
  } catch (error) {
    connection.close(error)
    if (handshakeSignal.aborted) throw handshakeSignal.reason
    throw error
  }
}

function positiveTimeout(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw new Error("Timeout must be a positive 32-bit integer in milliseconds")
  }
  return value
}
