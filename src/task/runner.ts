import type * as acp from "@agentclientprotocol/sdk"
import type { Tool } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { z } from "zod"
import {
  AcpOutputLimitError,
  spawnAntigravity,
  type AntigravityOptions,
  type AntigravitySession,
} from "../acp/process.js"
import {
  assertTaskMode,
  assertTaskRuntime,
  TaskModeError,
  type TaskModeContract,
} from "../acp/task-modes.js"
import { discoverModels, selectModel } from "../provider/catalog.js"
import {
  taskApproval,
  taskAuthority,
  TaskFailure,
  TASK_ACTION,
  TASK_PERMISSION_ACTION,
  type TaskHost,
} from "./host.js"

export const taskInput = z
  .object({
    task: z.string().trim().min(1).max(16_384),
    constraints: z.array(z.string().trim().min(1).max(2_048)).max(16),
    model: z.union([
      z.object({ id: z.string().trim().min(1).max(256) }).strict(),
      z.object({ name: z.string().trim().min(1).max(256) }).strict(),
    ]),
  })
  .strict()

export const taskOutput = z.object({
  status: z.enum([
    "completed",
    "failed",
    "blocked",
    "cancelled",
    "timed_out",
    "output_limit",
    "busy",
  ]),
  code: z.string(),
  message: z.string(),
  text: z.string(),
  modelID: z.string().optional(),
  stopReason: z.string().optional(),
  toolErrors: z.number(),
  permissionApprovals: z.number(),
  permissionRejections: z.number(),
  sideEffectsPossible: z.boolean(),
})
export type TaskInput = z.infer<typeof taskInput>
export type TaskOutput = z.infer<typeof taskOutput>

export interface TaskOptions {
  /** Explicit local-process attestation; not remote-workspace auto-detection. */
  localExecution: true
  modeContract: TaskModeContract
  /** Default: reject all incoming ACP permission requests. */
  permissions?: "deny" | "ask"
  modelConfigID?: string
  binary?: string
  timeoutMs?: number
  /** Test/approved harness seam only; never a model-controlled input. */
  open?: (options: AntigravityOptions) => Promise<AntigravitySession>
}

const MAX_TEXT = 64 * 1024
const MAX_UPDATES = 2048
const MAX_UPDATE_BYTES = 1024 * 1024
const MAX_ACTIVE = 4

export class TaskRunner {
  readonly #abort = new AbortController()
  readonly #active = new Map<string, Promise<unknown>>()

  constructor(
    private readonly ctx: TaskHost,
    private readonly options: TaskOptions,
  ) {}

  async close() {
    this.#abort.abort(new Error("Task plugin disposed"))
    await Promise.allSettled([...this.#active.values()])
  }

  run(input: unknown, call: Tool.Context, signal: AbortSignal): Promise<TaskOutput> {
    if (this.#active.has(call.sessionID) || this.#active.size >= MAX_ACTIVE) {
      return Promise.resolve(
        this.#empty(
          "busy",
          "busy",
          "One AGY task per host session and at most four tasks per plugin instance.",
        ),
      )
    }
    const work = this.#run(input, call, signal)
    this.#active.set(call.sessionID, work)
    void work.finally(() => this.#active.delete(call.sessionID)).catch(() => {})
    return work
  }

  #empty(status: TaskOutput["status"], code: string, message: string): TaskOutput {
    return {
      status,
      code,
      message,
      text: "",
      toolErrors: 0,
      permissionApprovals: 0,
      permissionRejections: 0,
      sideEffectsPossible: false,
    }
  }

  async #run(raw: unknown, call: Tool.Context, parentSignal: AbortSignal): Promise<TaskOutput> {
    const abort = new AbortController()
    const timer = setTimeout(
      () => abort.abort(new TaskFailure("timed_out", "AGY task deadline exceeded.")),
      this.options.timeoutMs ?? 120_000,
    )
    const signal = AbortSignal.any([parentSignal, this.#abort.signal, abort.signal])
    let owned: AntigravitySession | undefined
    let stage = "validation"
    let result = this.#empty("failed", "runtime_error", "AGY task did not complete.")
    let selectedID: string | undefined
    let selectedConfigID: string | undefined
    let textBytes = 0
    let updates = 0
    let updateBytes = 0
    let permissionRequests = 0
    const tools = new Map<string, string>()
    let pendingProgress: Promise<void> | undefined
    let dirtyProgress = false
    let progressCount = 0
    let progressClosed = false
    const progress = () => {
      dirtyProgress = true
      if (pendingProgress || progressClosed || progressCount >= 32 || signal.aborted) return
      dirtyProgress = false
      progressCount++
      pendingProgress = Effect.runPromise(
        call.progress({
          agyTask: { stage, text: result.text.slice(-2048), updates, toolCalls: tools.size },
        }),
        { signal },
      )
        .catch(() => {
          if (!signal.aborted)
            abort.abort(new TaskFailure("progress_failed", "Host progress delivery failed."))
        })
        .finally(() => {
          pendingProgress = undefined
          if (dirtyProgress) progress()
        })
    }
    const checkSelection = (options: readonly acp.SessionConfigOption[]) => {
      if (selectedID === undefined) return
      const catalog = discoverModels(options, selectedConfigID)
      if (catalog.currentModel !== selectedID) {
        throw new TaskFailure(
          "model_changed",
          "AGY changed the acknowledged task model; no fallback is accepted.",
        )
      }
    }
    const onUpdate = (update: acp.SessionUpdate) => {
      signal.throwIfAborted()
      updates++
      updateBytes += Buffer.byteLength(JSON.stringify(update))
      if (updates > MAX_UPDATES || updateBytes > MAX_UPDATE_BYTES) {
        throw new TaskFailure("output_limit", "AGY task update budget exceeded.")
      }
      if (update.sessionUpdate === "config_option_update") checkSelection(update.configOptions)
      if (stage !== "execution") return
      if (update.sessionUpdate === "agent_message_chunk") {
        if (update.content.type !== "text") {
          throw new TaskFailure("unsupported_output", "This task tool accepts text output only.")
        }
        textBytes += Buffer.byteLength(update.content.text)
        if (textBytes > MAX_TEXT)
          throw new TaskFailure(
            "output_limit",
            "AGY task text exceeds 64 KiB; partial output retained.",
          )
        result.text += update.content.text
      }
      if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
        const id = update.toolCallId
        const previous = tools.get(id)
        if (
          !id.trim() ||
          (update.sessionUpdate === "tool_call"
            ? previous !== undefined
            : previous === undefined) ||
          previous === "completed" ||
          previous === "failed" ||
          (previous === undefined && tools.size >= 256)
        ) {
          throw new TaskFailure(
            "tool_protocol_error",
            "AGY reported duplicate, unknown or excessive tool activity.",
          )
        }
        tools.set(id, update.status ?? previous ?? "pending")
        if (update.status === "failed") result.toolErrors++
      }
      // Thought content, raw tool inputs/results and diffs are not copied into progress.
      progress()
    }
    try {
      signal.throwIfAborted()
      const parsed = taskInput.safeParse(raw)
      if (!parsed.success || Buffer.byteLength(JSON.stringify(parsed.data)) > 32_768) {
        throw new TaskFailure(
          "invalid_input",
          "Provide task, explicit constraints, and exactly one model id or exact display name; no workspace/session arguments. Input limit: 32 KiB.",
        )
      }
      const input = parsed.data
      const cwd = await taskAuthority(this.ctx, call, signal)
      stage = "authorization"
      // Admission must also ask: generic Build allow must not silently start an agent.
      await taskApproval(
        this.ctx,
        call,
        TASK_ACTION,
        "delegate",
        {
          cwd,
          task: input.task,
          constraints: input.constraints,
          warning:
            "Standalone AGY worker with its own settings/tools; not a sandbox. Parent system instructions are not automatically inherited.",
        },
        signal,
      )
      await taskAuthority(this.ctx, call, signal, cwd)
      stage = "startup"
      progress()
      owned = await (this.options.open ?? spawnAntigravity)({
        cwd,
        signal,
        taskModeContract: this.options.modeContract,
        handshakeTimeoutMs: 10_000,
        cancellationTimeoutMs: 1_000,
        maxStdoutBytes: 2 * 1024 * 1024,
        ...(this.options.binary ? { binary: this.options.binary } : {}),
        onSessionUpdate: onUpdate,
        requestPermission: async (request, permissionSignal) => {
          const reject = () => {
            result.permissionRejections++
            const ids = request.options.map((option) => option.optionId)
            const deny = request.options.filter((option) => option.kind === "reject_once")
            return !permissionSignal.aborted &&
              ids.every((id) => id.trim()) &&
              new Set(ids).size === ids.length &&
              deny.length === 1
              ? { outcome: { outcome: "selected" as const, optionId: deny[0]!.optionId } }
              : { outcome: { outcome: "cancelled" as const } }
          }
          permissionRequests++
          const once = request.options.filter((option) => option.kind === "allow_once")
          const ids = request.options.map((option) => option.optionId)
          if (
            this.options.permissions !== "ask" ||
            permissionSignal.aborted ||
            signal.aborted ||
            stage !== "execution" ||
            permissionRequests > 64 ||
            !request.toolCall.toolCallId.trim() ||
            once.length !== 1 ||
            ids.some((id) => !id.trim()) ||
            new Set(ids).size !== ids.length ||
            Buffer.byteLength(JSON.stringify(request)) > 16_384
          )
            return reject()
          try {
            await taskAuthority(this.ctx, call, permissionSignal, cwd)
            await taskApproval(
              this.ctx,
              call,
              TASK_PERMISSION_ACTION,
              `tool:${request.toolCall.toolCallId}`,
              { cwd, toolCall: request.toolCall },
              permissionSignal,
            )
            await taskAuthority(this.ctx, call, permissionSignal, cwd)
            permissionSignal.throwIfAborted()
            signal.throwIfAborted()
            owned?.signal.throwIfAborted()
            result.permissionApprovals++
            return { outcome: { outcome: "selected", optionId: once[0]!.optionId } }
          } catch (error) {
            if (error instanceof TaskFailure && error.code === "unsupported_context")
              abort.abort(error)
            return reject()
          }
        },
      })
      signal.throwIfAborted()
      owned.signal.throwIfAborted()
      // Injected openers are not trusted to have honored the requested guards.
      assertTaskRuntime(owned.initialization, this.options.modeContract)
      assertTaskMode(owned.session, owned.configOptions, this.options.modeContract)
      stage = "selection"
      const catalog = discoverModels(owned.configOptions, this.options.modelConfigID)
      const matches = catalog.models.filter((model) =>
        "id" in input.model
          ? model.id === input.model.id
          : model.name.trim().toLowerCase() === input.model.name.trim().toLowerCase(),
      )
      if (matches.length !== 1) {
        const offered = catalog.models.slice(0, 12).map((model) => ({
          id: model.id.slice(0, 128),
          name: model.name.slice(0, 128),
        }))
        throw new TaskFailure(
          "model_unresolved",
          `No unique live model match. Use an exact offered ID; no aliases are guessed. Offered (at most 12): ${JSON.stringify(offered)}`,
        )
      }
      const target = matches[0]!.id
      selectedConfigID = await selectModel(owned, target, catalog.configID, signal)
      selectedID = target
      result.modelID = target.slice(0, 256)
      assertTaskMode(owned.session, owned.configOptions, this.options.modeContract)
      checkSelection(owned.configOptions)
      await taskAuthority(this.ctx, call, signal, cwd)
      owned.signal.throwIfAborted()
      stage = "execution"
      progress()
      // Deliberately a standalone user-level task, NOT a host system-prompt replacement.
      const prompt = `Standalone delegated task:\n${input.task}\n\nExplicit task constraints (not inherited host system instructions):\n${input.constraints.map((item, index) => `${index + 1}. ${item}`).join("\n") || "(none supplied)"}\n\nReturn a final text report describing the outcome, any changes and failures.`
      result.sideEffectsPossible = true
      const response = await owned.prompt(prompt, { signal })
      signal.throwIfAborted()
      owned.signal.throwIfAborted()
      checkSelection(owned.configOptions)
      assertTaskMode(owned.session, owned.configOptions, this.options.modeContract)
      result.stopReason = response.stopReason
      const unfinished = [...tools.values()].some(
        (status) => status !== "completed" && status !== "failed",
      )
      if (response.stopReason === "cancelled") {
        result.status = "cancelled"
        result.code = "agent_cancelled"
        result.message = "AGY cancelled the task; partial output may be present."
      } else if (
        response.stopReason !== "end_turn" ||
        result.toolErrors ||
        result.permissionRejections ||
        unfinished
      ) {
        result.status = "failed"
        result.code = "incomplete_task"
        result.message =
          "AGY stopped with tool failures, rejected permissions, unfinished tools or a non-completion stop reason. No retry was performed."
      } else {
        result.status = "completed"
        result.code = "end_turn"
        result.message =
          "AGY ended its task turn. This is an agent report, not independently verified task success."
      }
    } catch (error) {
      // Preserve host admission rejection/feedback as Tool.Error, as required
      // by the public API; never convert a denied delegation into normal output.
      if (stage === "authorization" && !signal.aborted && !(error instanceof TaskFailure))
        throw error
      const reason: unknown = signal.aborted ? signal.reason : error
      if (reason instanceof TaskFailure) {
        result.status =
          reason.code === "timed_out"
            ? "timed_out"
            : reason.code === "output_limit"
              ? "output_limit"
              : "blocked"
        result.code = reason.code
        result.message = reason.message
      } else if (signal.aborted) {
        result.status = "cancelled"
        result.code = "cancelled"
        result.message = "AGY task was stopped; no retry or follow-up session was created."
      } else if (reason instanceof TaskModeError) {
        result.status = "blocked"
        result.code = "mode_rejected"
        result.message = reason.message
      } else if (reason instanceof AcpOutputLimitError) {
        result.status = "output_limit"
        result.code = "output_limit"
        result.message = "AGY stdout exceeded the 2 MiB lifetime byte budget."
      } else {
        result.status = "failed"
        result.code = "runtime_error"
        // Never return raw stderr, JSON-RPC errors, account data or stack traces.
        result.message = `AGY failed during ${stage}. Check the official CLI installation and the verified runtime/mode/selector contract in a separately approved test. No automatic retry.`
      }
    } finally {
      progressClosed = true
      try {
        await owned?.close()
      } catch {
        result.status = "failed"
        result.code = "cleanup_failed"
        result.message =
          "AGY cleanup failed; process termination is not confirmed. Do not retry automatically."
      }
      abort.abort()
      clearTimeout(timer)
      await pendingProgress
    }
    return result
  }
}
