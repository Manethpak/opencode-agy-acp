import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { spawnAntigravity } from "../acp/process.js"
import {
  assertInitialMode,
  assertModeRuntime,
  assertNoModeConfig,
  requireModeContract,
  type AcpModeContract,
} from "../acp/modes.js"
import { AcpAdapter, type OpenSession } from "./adapter.js"
import { discoverModels } from "./catalog.js"
import { permissionBridge, registerPermissionPolicy } from "./permissions.js"
import { PROVIDER_ID, registerProvider } from "./register.js"
import { SessionRouter } from "./routing.js"

/**
 * Internal M1 seam for an explicit mock-host/approved integration harness.
 * NOT called/exported by the package entrypoint and NOT an enablement option.
 * No persisted catalog or account credentials are read by this plugin.
 */
export function registerAcpProvider(
  ctx: Context,
  options: { open?: OpenSession; modelConfigID?: string; modeContract: AcpModeContract },
) {
  return Effect.gen(function* () {
    const modeContract = requireModeContract(options.modeContract)
    const open = options.open ?? spawnAntigravity
    const catalog = yield* Effect.tryPromise(async (signal) => {
      const discovery = await open({ cwd: ctx.location.directory, signal, modeContract })
      try {
        // Treat injected openers as a seam, not proof that connection options
        // were honored. Validate before reading/publishing their live catalog.
        discovery.signal.throwIfAborted()
        assertModeRuntime(discovery.initialization, modeContract)
        if (!Array.isArray(discovery.session.configOptions)) {
          throw new Error("ACP discovery initial configuration is absent or malformed")
        }
        assertInitialMode(discovery.session, modeContract)
        discoverModels(discovery.session.configOptions, options.modelConfigID)
        const configOptions = structuredClone(discovery.configOptions)
        if (!Array.isArray(configOptions)) {
          throw new Error("ACP discovery configuration is absent or malformed")
        }
        assertNoModeConfig(configOptions)
        const catalog = discoverModels(configOptions, options.modelConfigID)
        discovery.signal.throwIfAborted()
        return catalog
      } finally {
        await discovery.close()
      }
    }).pipe(Effect.orDie)
    const router = new SessionRouter(ctx)
    const adapter = new AcpAdapter({
      router,
      open,
      modeContract,
      ...(options.modelConfigID ? { modelConfigID: options.modelConfigID } : {}),
      permission: (route) => permissionBridge(ctx, route, route.cwd),
    })
    yield* Effect.addFinalizer(() => Effect.promise(() => adapter.close()))
    yield* router.register()
    yield* registerPermissionPolicy(ctx)
    yield* ctx.session.hook(
      "context",
      (event) =>
        Effect.sync(() => {
          // AGY is an agent, not a raw-model endpoint for OpenCode's tool loop.
          for (const name of Object.keys(event.tools)) delete event.tools[name]
        }),
      { providerID: PROVIDER_ID },
    )
    yield* ctx.session.hook(
      "retry",
      (event) =>
        Effect.sync(() => {
          event.decision = { retry: false }
        }),
      { providerID: PROVIDER_ID },
    )
    yield* registerProvider(ctx, catalog.models, (modelID) => adapter.model(modelID))
    return adapter
  })
}
