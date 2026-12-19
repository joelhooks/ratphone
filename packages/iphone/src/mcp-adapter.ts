import { Effect, Exit, Layer, Option, Ref, Schema, Scope, Semaphore } from "effect"
import { McpClient, McpProtocol } from "effect/ai"
import type { McpClientError, McpSchema } from "effect/ai"
import { Base64 } from "effect/encoding"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { DaemonUnavailable } from "./errors.ts"
import { daemonFix } from "./interpret.ts"
import { IphoneControl, type DaemonResult, type DaemonTool, type Transport } from "./port.ts"

const Executable = Schema.String.check(
  Schema.isPattern(/^\/?[A-Za-z0-9_.+-]+(?:\/[A-Za-z0-9_.+-]+)*$/u, {
    message: "Use a plain executable name or absolute path without spaces or shell characters",
  }),
)
const SshHost = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/u, {
    message: "Use user@host or an ssh config alias; it cannot start with - or contain spaces",
  }),
)

export const TransportConfig = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("local"),
    command: Schema.optional(Executable),
  }),
  Schema.Struct({
    kind: Schema.Literal("ssh"),
    host: SshHost,
    command: Schema.optional(Executable),
    connectTimeout: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 }))),
  }),
])
export type TransportConfig = typeof TransportConfig.Type

const defaultCommand = "iphone-control"

export const commandLine = (config: TransportConfig): readonly [string, readonly string[]] => {
  const command = config.command ?? defaultCommand
  if (config.kind === "local") return [command, ["mcp"]]
  return [
    "ssh",
    [
      "-T",
      "-o",
      "BatchMode=yes",
      "-o",
      `ConnectTimeout=${config.connectTimeout ?? 15}`,
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ServerAliveCountMax=3",
      "--",
      config.host,
      `${command} mcp`,
    ],
  ]
}

const readOnlyTools = new Set<DaemonTool>([
  "iphone_status",
  "iphone_screenshot",
  "iphone_list_elements",
  "iphone_list_apps",
  "iphone_list_devices",
])

interface Connection {
  readonly client: McpClient.McpClient
  readonly tools: ReadonlyMap<string, McpSchema.Tool>
  readonly scope: Scope.Closeable
}

export const resultOf = (result: McpSchema.CallToolResult): DaemonResult => {
  const before: string[] = []
  const after: string[] = []
  let image: DaemonResult["image"]
  for (const block of result.content) {
    if (block.type === "text") (image === undefined ? before : after).push(block.text)
    if (block.type === "image" && image === undefined)
      image = { mimeType: block.mimeType, data: Base64.encode(block.data) }
  }
  const caption = after.join("\n")
  return {
    isError: result.isError === true,
    text: before.join("\n"),
    ...(image === undefined ? {} : { image: caption === "" ? image : { ...image, caption } }),
    ...(result.structuredContent === undefined ? {} : { structured: result.structuredContent }),
  }
}

const describe = (transport: Transport, config: TransportConfig, error: McpClientError.McpClientError) => {
  const detail = error.message
  if (config.kind === "ssh" && /\(255\)/u.test(detail))
    return `ssh could not reach ${config.host} (${detail}).`
  if (/\(127\)/u.test(detail))
    return `${config.command ?? defaultCommand} was not found on the ${transport === "ssh" ? "remote host" : "path"} (${detail}).`
  return `iphone-control mcp is unavailable: ${detail}`
}

export const layer = (config: TransportConfig, version: string) =>
  Layer.effect(
    IphoneControl,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const transport: Transport = config.kind
      const [command, args] = commandLine(config)
      const state = yield* Ref.make(Option.none<Connection>())
      const lock = yield* Semaphore.make(1)
      const unavailable = (error: McpClientError.McpClientError) =>
        new DaemonUnavailable({
          transport,
          message: describe(transport, config, error),
          fix: daemonFix(transport),
        })

      const drop = Effect.fn("IphoneControl.drop")(function* () {
        const current = yield* Ref.getAndSet(state, Option.none())
        if (Option.isSome(current)) yield* Scope.close(current.value.scope, Exit.void)
      })

      const open = Effect.fn("IphoneControl.connect")(function* () {
        const scope = yield* Scope.make()
        const connected = yield* Effect.gen(function* () {
          const link = yield* McpClient.stdio({
            command: ChildProcess.make(command, [...args]),
            protocol: McpProtocol.v2025_11_25,
          })
          const client = yield* McpClient.make({ name: "ratphone", version, timeout: "30 seconds" }).pipe(
            Effect.provideService(McpClient.Transport, link),
          )
          const listed = yield* client.listTools()
          return { client, tools: new Map(listed.map((tool) => [tool.name, tool])), scope }
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Scope.provide(scope),
          Effect.onError(() => Scope.close(scope, Exit.void)),
        )
        yield* Ref.set(state, Option.some(connected))
        return connected
      })

      const connection = lock.withPermit(
        Ref.get(state).pipe(
          Effect.flatMap((current) => (Option.isSome(current) ? Effect.succeed(current.value) : open())),
        ),
      )

      const once = (tool: DaemonTool, input: Readonly<Record<string, unknown>>) =>
        Effect.gen(function* () {
          const { client, tools } = yield* connection
          const descriptor = tools.get(tool)
          if (descriptor === undefined)
            return {
              isError: true,
              text: `This iphone-control has no ${tool} tool. Upgrade iphone-control on the control host.`,
            } satisfies DaemonResult
          const result = yield* client.callTool(
            { tool: descriptor, arguments: { ...input } },
            { timeout: "120 seconds" },
          )
          return resultOf(result)
        }).pipe(Effect.tapError(() => drop()))

      yield* Effect.addFinalizer(() => drop())

      return IphoneControl.of({
        transport,
        call: Effect.fn("IphoneControl.call")(function* (tool, input) {
          yield* Effect.annotateCurrentSpan({ "ratphone.tool": tool, "ratphone.transport": transport })
          const first = yield* once(tool, input).pipe(Effect.result)
          if (first._tag === "Success") return first.success
          if (!readOnlyTools.has(tool)) return yield* Effect.fail(unavailable(first.failure))
          return yield* once(tool, input).pipe(Effect.mapError(unavailable))
        }),
      })
    }),
  )
