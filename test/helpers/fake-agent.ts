import * as acp from "@agentclientprotocol/sdk"

export type PromptHandler = (
  params: acp.PromptRequest,
  client: acp.AgentContext,
) => Promise<acp.PromptResponse>

export interface FakeAgentOptions {
  protocolVersion?: number
  initialize?: (params: acp.InitializeRequest) => Promise<acp.InitializeResponse>
  onNew?: (params: acp.NewSessionRequest) => void
  newSession?: (
    params: acp.NewSessionRequest,
    client: acp.AgentContext,
  ) => acp.NewSessionResponse | Promise<acp.NewSessionResponse>
  configure?: (
    params: acp.SetSessionConfigOptionRequest,
    client: acp.AgentContext,
  ) => acp.SetSessionConfigOptionResponse | Promise<acp.SetSessionConfigOptionResponse>
  prompt?: PromptHandler
  cancel?: (params: acp.CancelNotification) => void
}

/** Real SDK client and agent, connected by JSON-RPC message streams, no account. */
export function fakeAgent(options: FakeAgentOptions = {}) {
  const incoming = new TransformStream<acp.AnyMessage, acp.AnyMessage>()
  let output: TransformStreamDefaultController<acp.AnyMessage>
  const outgoing = new TransformStream<acp.AnyMessage, acp.AnyMessage>({
    start(controller) {
      output = controller
    },
  })
  const app = acp
    .agent({ name: "fake-antigravity" })
    .onRequest(acp.methods.agent.initialize, ({ params }) =>
      options.initialize
        ? options.initialize(params)
        : { protocolVersion: options.protocolVersion ?? acp.PROTOCOL_VERSION },
    )
    .onRequest(acp.methods.agent.session.new, ({ params, client }) => {
      options.onNew?.(params)
      return options.newSession?.(params, client) ?? { sessionId: "fake-session" }
    })
    .onRequest(acp.methods.agent.session.setConfigOption, ({ params, client }) => {
      if (!options.configure) throw new Error("Fake agent does not support config selection")
      return options.configure(params, client)
    })
    .onRequest(acp.methods.agent.session.prompt, ({ params, client }) =>
      options.prompt ? options.prompt(params, client) : { stopReason: "end_turn" },
    )
    .onNotification(acp.methods.agent.session.cancel, ({ params }) => options.cancel?.(params))

  const connection = app.connect({ readable: incoming.readable, writable: outgoing.writable })
  return {
    connection,
    stream: { readable: outgoing.readable, writable: incoming.writable },
    disconnect() {
      // Closing an SDK connection only closes its own reader. A crashed child
      // also ends stdout; terminate this stream to model that actual EOF.
      output.terminate()
      connection.close()
    },
  }
}
