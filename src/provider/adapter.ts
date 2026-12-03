import { isDeepStrictEqual } from "node:util"
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Message,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider"
import type { AcpSession, ConnectOptions } from "../acp/session.js"
import {
  assertInitialMode,
  assertModeRuntime,
  requireModeContract,
  type AcpModeContract,
} from "../acp/modes.js"
import { discoverModels, selectModel } from "./catalog.js"
import { TurnEvents } from "./events.js"
import type { Route, SessionRouter } from "./routing.js"

export interface OwnedSession extends Omit<AcpSession, "close"> {
  close(): void | Promise<void>
}
export type OpenSession = (options: ConnectOptions) => Promise<OwnedSession>

interface Conversation {
  cwd: string
  modelID: string
  expected: unknown[]
  busy: boolean
  poisoned: boolean
  session?: OwnedSession
}

/** Compare semantic history, not metadata/cache hints or JSON object key order. */
function history(prompt: readonly LanguageModelV3Message[]): unknown[] {
  return structuredClone(
    prompt.map((message) => {
      if (message.role === "system") return { role: "system", content: message.content }
      const content: unknown[] = []
      for (const part of message.content) {
        let item: Record<string, unknown>
        if (part.type === "text" || part.type === "reasoning") {
          const previous = content.at(-1) as Record<string, unknown> | undefined
          if (previous?.type === part.type) {
            previous.text = String(previous.text) + part.text
            continue
          }
          item = { type: part.type, text: part.text }
        } else if (part.type === "tool-call" && part.providerExecuted === true) {
          item = { type: part.type, id: part.toolCallId, name: part.toolName, input: part.input }
        } else if (part.type === "tool-result") {
          item = { type: part.type, id: part.toolCallId, name: part.toolName, output: part.output }
        } else {
          throw new Error("ACP cannot replay attachments, approvals, or host-executed tools")
        }
        content.push(item)
      }
      return { role: message.role, content }
    }),
  )
}

function userText(message: LanguageModelV3Message | undefined) {
  if (message?.role !== "user" || message.content.some((part) => part.type !== "text")) {
    throw new Error("ACP requires one new text-only user message")
  }
  const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("")
  if (!text.trim()) throw new Error("ACP user message must not be empty")
  return text
}

export class AcpAdapter {
  readonly #conversations = new Map<string, Conversation>()
  readonly #tasks = new Set<Promise<void>>()
  readonly #shutdown = new AbortController()
  readonly #modeContract: AcpModeContract
  #closed = false

  constructor(
    private readonly options: {
      router: SessionRouter
      open: OpenSession
      modelConfigID?: string
      modeContract: AcpModeContract
      permission: (route: Route) => ConnectOptions["requestPermission"]
    },
  ) {
    this.#modeContract = requireModeContract(options.modeContract)
  }

  model(modelID: string): LanguageModelV3 {
    return {
      specificationVersion: "v3",
      provider: "antigravity",
      modelId: modelID,
      supportedUrls: {},
      async doGenerate() {
        throw new Error("ACP non-streaming/stateless generation is unsupported")
      },
      doStream: async (options) => this.stream(modelID, options),
    }
  }

  async close() {
    this.#closed = true
    this.#shutdown.abort(new Error("ACP adapter unloaded"))
    await Promise.allSettled([...this.#tasks])
    await Promise.allSettled(
      [...this.#conversations.values()].map(async (entry) => entry.session?.close()),
    )
    this.#conversations.clear()
    this.options.router.clear()
  }

  private async stream(modelID: string, options: LanguageModelV3CallOptions) {
    if (this.#closed) throw new Error("ACP adapter is closed")
    const stop = new AbortController()
    const signal = AbortSignal.any(
      [stop.signal, this.#shutdown.signal, options.abortSignal].filter(
        (item) => item !== undefined,
      ),
    )
    signal.throwIfAborted()
    if (
      options.tools?.length ||
      (options.toolChoice &&
        options.toolChoice.type !== "auto" &&
        options.toolChoice.type !== "none")
    ) {
      throw new Error("ACP owns its tools; OpenCode tool definitions/forced calls are unsupported")
    }
    if (
      options.responseFormat?.type === "json" ||
      options.includeRawChunks ||
      options.stopSequences?.length ||
      [
        options.temperature,
        options.topP,
        options.topK,
        options.seed,
        options.presencePenalty,
        options.frequencyPenalty,
        options.maxOutputTokens,
      ].some((value) => value !== undefined) ||
      Object.values(options.providerOptions ?? {}).some((value) => Object.keys(value).length > 0)
    ) {
      throw new Error("ACP does not support raw-model generation settings in M1")
    }
    const route = await this.options.router.claim(options, modelID, signal)
    signal.throwIfAborted()
    const normalized = history(options.prompt)
    const text = userText(options.prompt.at(-1))
    let entry = this.#conversations.get(route.sessionID)
    if (entry) {
      if (entry.poisoned)
        throw new Error("ACP conversation failed/interrupted; explicit recovery is required")
      if (entry.busy) throw new Error("ACP conversation already has an active turn")
      if (
        entry.cwd !== route.cwd ||
        entry.modelID !== modelID ||
        !isDeepStrictEqual(normalized.slice(0, -1), entry.expected)
      ) {
        throw new Error("ACP context divergence, session move, or model switch is unsupported")
      }
    } else {
      if (options.prompt.slice(0, -1).some((message) => message.role !== "system")) {
        throw new Error("Cannot attach a new ACP conversation to existing OpenCode history")
      }
      if (this.#conversations.size >= 64) throw new Error("ACP conversation limit reached")
      entry = { cwd: route.cwd, modelID, expected: [], busy: false, poisoned: false }
      this.#conversations.set(route.sessionID, entry)
    }
    entry.busy = true
    const conversation = entry
    let task: Promise<void>
    const stream = new ReadableStream<LanguageModelV3StreamPart>(
      {
        start: (controller) => {
          const emit = (part: LanguageModelV3StreamPart) => {
            signal.throwIfAborted()
            controller.enqueue(part)
            if ((controller.desiredSize ?? 0) < 0) {
              throw new Error("ACP output exceeded the bounded stream buffer")
            }
          }
          task = (async () => {
            try {
              if (!conversation.session) {
                const systemPrompt = options.prompt
                  .filter((message) => message.role === "system")
                  .map((message) => message.content)
                  .join("\n\n")
                const requestPermission = this.options.permission(route)
                conversation.session = await this.options.open({
                  cwd: route.cwd,
                  signal,
                  modeContract: this.#modeContract,
                  ...(systemPrompt ? { systemPrompt } : {}),
                  ...(requestPermission ? { requestPermission } : {}),
                })
              }
              signal.throwIfAborted()
              const session = conversation.session
              // Validate the initial response even for an injected session
              // factory. connectSession additionally guards handshake/idle
              // updates and refuses every later mode notification.
              assertModeRuntime(session.initialization, this.#modeContract)
              assertInitialMode(session.session, this.#modeContract)
              const configID = await selectModel(
                session,
                modelID,
                this.options.modelConfigID,
                signal,
              )
              assertInitialMode(
                { ...session.session, configOptions: [...session.configOptions] },
                this.#modeContract,
              )
              emit({ type: "stream-start", warnings: [] })
              const events = new TurnEvents(emit)
              const result = await session.prompt(text, {
                signal,
                onUpdate: (update) => {
                  if (
                    update.sessionUpdate === "config_option_update" &&
                    discoverModels(update.configOptions, configID).currentModel !== modelID
                  ) {
                    throw new Error("ACP changed the selected model during the turn")
                  }
                  events.update(update)
                },
              })
              events.finish(result.stopReason)
              conversation.expected = history([
                ...options.prompt,
                { role: "assistant", content: events.content },
              ])
              controller.close()
            } catch (error) {
              conversation.poisoned = true
              await Promise.allSettled([
                Promise.resolve().then(() => conversation.session?.close()),
              ])
              try {
                controller.error(error)
              } catch {
                /* Reader already cancelled. */
              }
            } finally {
              conversation.busy = false
            }
          })()
          this.#tasks.add(task)
          void task.finally(() => this.#tasks.delete(task))
        },
        cancel: async (reason: unknown) => {
          stop.abort(reason ?? new Error("ACP stream reader cancelled"))
          await task
        },
      },
      {
        highWaterMark: 1_048_576,
        size: (part) => Buffer.byteLength(JSON.stringify(part)),
      },
    )
    return { stream }
  }
}
