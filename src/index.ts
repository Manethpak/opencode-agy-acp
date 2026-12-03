import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"

/**
 * Safe scaffold entrypoint. Loading it never launches AGY, changes the selected
 * provider, registers placeholder models, or reads credentials.
 */
export default Plugin.define({
  id: "antigravity-acp",
  effect: (ctx) =>
    Effect.logInfo(
      `Antigravity ACP scaffold loaded in OpenCode ${ctx.app.version}; task tool and legacy provider disabled.`,
    ),
})
