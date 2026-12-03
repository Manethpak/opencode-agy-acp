import type * as acp from "@agentclientprotocol/sdk"
import type {
  JSONValue,
  LanguageModelV3FinishReason,
  LanguageModelV3Message,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from "@ai-sdk/provider"

export const UNKNOWN_USAGE: LanguageModelV3Usage = {
  inputTokens: {
    total: undefined,
    noCache: undefined,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
}

type AssistantContent = Extract<LanguageModelV3Message, { role: "assistant" }>["content"]

/** Reject non-JSON values rather than leaking arbitrary agent objects into host events. */
function json(value: unknown): JSONValue {
  const encoded = JSON.stringify(value)
  if (encoded === undefined) throw new Error("ACP tool value is not JSON")
  return JSON.parse(encoded) as JSONValue
}

export class TurnEvents {
  readonly content: AssistantContent = []
  readonly #tools = new Map<string, { call: acp.ToolCall; name: string; done: boolean }>()
  #fragment: { kind: "text" | "reasoning"; id: string } | undefined
  #index = 0

  constructor(private readonly emit: (part: LanguageModelV3StreamPart) => void) {}

  update(update: acp.SessionUpdate) {
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
      case "agent_thought_chunk": {
        if (update.content.type !== "text") throw new Error("ACP supports only text output in M1")
        const kind = update.sessionUpdate === "agent_message_chunk" ? "text" : "reasoning"
        if (this.#fragment?.kind !== kind) {
          this.closeFragment()
          this.#fragment = { kind, id: `acp-${this.#index++}` }
          this.emit({ type: `${kind}-start`, id: this.#fragment.id })
          this.content.push({ type: kind, text: "" })
        }
        const last = this.content.at(-1)
        if (last?.type !== kind) throw new Error("ACP fragment ordering is inconsistent")
        last.text += update.content.text
        this.emit({ type: `${kind}-delta`, id: this.#fragment!.id, delta: update.content.text })
        break
      }
      case "tool_call":
        this.closeFragment()
        if (this.#tools.has(update.toolCallId)) throw new Error("Duplicate ACP tool call")
        this.#tools.set(update.toolCallId, {
          call: { ...update },
          name: update.name || `agy_${update.kind ?? "tool"}`,
          done: false,
        })
        this.emit({
          type: "tool-input-start",
          id: update.toolCallId,
          toolName: this.#tools.get(update.toolCallId)!.name,
          providerExecuted: true,
          dynamic: true,
          title: update.title,
        })
        this.finishTool(update.toolCallId)
        break
      case "tool_call_update": {
        this.closeFragment()
        const tool = this.#tools.get(update.toolCallId)
        if (!tool || tool.done) throw new Error("Unknown or already finished ACP tool call")
        // ACP updates replace fields; they are not JSON input string deltas.
        for (const field of [
          "title",
          "name",
          "kind",
          "status",
          "content",
          "locations",
          "rawInput",
          "rawOutput",
        ] as const) {
          if (update[field] !== undefined && update[field] !== null) {
            Object.assign(tool.call, { [field]: update[field] })
          }
        }
        this.finishTool(update.toolCallId)
        break
      }
      case "current_mode_update":
        throw new Error("Unexpected ACP mode change; mode mapping is unsupported")
      case "user_message_chunk":
        // ACP may echo the submitted user message. Never render it as assistant output.
        break
      default:
        // Catalog/mode validation is owned by the adapter. Plans, commands,
        // titles, state and usage are not tool calls and never become executors.
        break
    }
  }

  finish(stopReason: acp.StopReason) {
    this.closeFragment()
    if ([...this.#tools.values()].some((tool) => !tool.done)) {
      throw new Error("ACP ended a turn with unfinished tool calls")
    }
    if (stopReason === "cancelled") throw new Error("ACP turn was cancelled")
    const reasons: Record<
      Exclude<acp.StopReason, "cancelled">,
      LanguageModelV3FinishReason["unified"]
    > = {
      end_turn: "stop",
      max_tokens: "length",
      max_turn_requests: "length",
      refusal: "content-filter",
    }
    this.emit({
      type: "finish",
      finishReason: { unified: reasons[stopReason], raw: stopReason },
      usage: UNKNOWN_USAGE,
    })
  }

  private closeFragment() {
    if (!this.#fragment) return
    this.emit({ type: `${this.#fragment.kind}-end`, id: this.#fragment.id })
    this.#fragment = undefined
  }

  private finishTool(id: string) {
    const tool = this.#tools.get(id)!
    if (tool.call.status !== "completed" && tool.call.status !== "failed") return
    tool.done = true
    const rawInput = tool.call.rawInput ?? {}
    const input = json(
      typeof rawInput === "object" && rawInput !== null && !Array.isArray(rawInput)
        ? rawInput
        : { value: rawInput },
    )
    const metadata = { antigravity: { title: tool.call.title, status: tool.call.status } }
    this.emit({ type: "tool-input-delta", id, delta: JSON.stringify(input) })
    this.emit({ type: "tool-input-end", id })
    this.emit({
      type: "tool-call",
      toolCallId: id,
      toolName: tool.name,
      input: JSON.stringify(input),
      providerExecuted: true,
      dynamic: true,
      providerMetadata: metadata,
    })
    this.content.push({
      type: "tool-call",
      toolCallId: id,
      toolName: tool.name,
      input,
      providerExecuted: true,
    })
    const details = json(tool.call)!
    const failed = tool.call.status === "failed"
    const result = failed ? JSON.stringify(details) : details
    this.emit({
      type: "tool-result",
      toolCallId: id,
      toolName: tool.name,
      result,
      isError: failed,
      dynamic: true,
      providerMetadata: metadata,
    })
    this.content.push({
      type: "tool-result",
      toolCallId: id,
      toolName: tool.name,
      output: failed ? { type: "text", value: result as string } : { type: "json", value: result },
    })
  }
}
