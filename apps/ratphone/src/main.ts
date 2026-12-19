import metadata from "../package.json" with { type: "json" }
import { createInterface } from "node:readline/promises"
import { resolve } from "node:path"
import { toCommand } from "@rat-stack/capability"
import {
  batch,
  doctor,
  launchApp,
  listApps,
  listDevices,
  listElements,
  longPress,
  openUrl,
  PhoneApproval,
  PolicyRefused,
  pressButton,
  refuse,
  refuseAll,
  screenshot,
  scrollCollect,
  selectDevice,
  status,
  swipe,
  tap,
  tapElement,
  terminateApp,
  typeText,
  waitFor,
  type ActionResult,
  type ApprovalRequest,
} from "@ratphone/iphone"
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { CurrentSurface } from "@rat-stack/capability/authorize"
import { Cause, Config, Console, Effect, FileSystem, Layer, Option, Schema } from "effect"
import { Command, Flag } from "effect/cli"
import { Base64 } from "effect/encoding"
import { defaultConfigPath, example, loadConfig, phoneLayer, receiptsPath } from "./config.ts"

process.umask(0o077)
const { version } = metadata
const args = process.argv.slice(2)

const configPath = Effect.gen(function* () {
  const at = args.indexOf("--config")
  if (at >= 0) {
    const path = args[at + 1]
    args.splice(at, 2)
    if (path !== undefined && !path.startsWith("-")) return resolve(path)
  }
  return yield* Config.String("RATPHONE_CONFIG").pipe(Config.withDefault(defaultConfigPath()))
})

const ask = Effect.fn("Ratphone.ask")(function* (request: ApprovalRequest) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) return yield* Effect.fail(refuse(request))
  const answer = yield* Effect.tryPromise({
    try: async () => {
      const prompt = createInterface({ input: process.stdin, output: process.stderr })
      try {
        return await prompt.question(
          `ratphone: ${request.capability} ${request.target}\n${request.reason}\nType "approve" to run it once: `,
        )
      } finally {
        prompt.close()
      }
    },
    catch: () => refuse(request),
  })
  if (answer.trim() === "approve") return
  return yield* new PolicyRefused({
    capability: request.capability,
    target: request.target,
    reason: "The operator declined at the terminal.",
    fix: "Nothing to do; the phone was not touched.",
  })
})

const program = Effect.gen(function* () {
  const path = yield* configPath
  const phone = Layer.unwrap(loadConfig(path).pipe(Effect.map((config) => phoneLayer(config, version))))
  const terminal = { approve: ask }

  const text = (result: { readonly text: string }) => result.text
  const action = (result: ActionResult) =>
    result.screenshot === undefined ? result.text : `${result.text}\n(screenshot attached; use --json)`
  const cli = <C extends Parameters<typeof toCommand>[0]>(
    capability: C,
    options: Parameters<typeof toCommand<C>>[1],
  ) =>
    toCommand(capability, options).pipe(Command.provideSync(PhoneApproval, terminal), Command.provide(phone))

  const shot = Command.make(
    "screenshot",
    {
      out: Flag.String("out").pipe(Flag.withDescription("Write the JPEG here")),
      x: Flag.Finite("x").pipe(Flag.optional),
      y: Flag.Finite("y").pipe(Flag.optional),
      width: Flag.Finite("width").pipe(Flag.optional),
      height: Flag.Finite("height").pipe(Flag.optional),
    },
    Effect.fn("Cli.screenshot")(function* (input) {
      const region = Object.fromEntries(
        (["x", "y", "width", "height"] as const).flatMap((key) => {
          const value = input[key]
          return Option.isSome(value) ? [[key, value.value]] : []
        }),
      )
      const decoded = yield* Schema.decodeUnknownEffect(screenshot.contract.input)(region)
      const result = yield* screenshot.handler(decoded).pipe(Effect.provideService(CurrentSurface, "cli"))
      const bytes = Base64.decode(result.screenshot.data)
      if (bytes._tag === "Failure") return yield* Effect.die(bytes.failure)
      const fs = yield* FileSystem.FileSystem
      const out = resolve(input.out)
      yield* fs.writeFile(out, bytes.success, { mode: 0o600 })
      yield* Console.log(
        JSON.stringify({
          out,
          bytes: bytes.success.length,
          mimeType: result.screenshot.mimeType,
          text: result.text,
        }),
      )
    }),
  ).pipe(
    Command.withDescription("Capture the screen and write the JPEG to --out. Pixels equal tap points."),
    Command.provide(phone),
  )

  const mcp = Command.make(
    "mcp",
    {
      codeMode: Flag.Boolean("code-mode").pipe(
        Flag.withDefault(false),
        Flag.withDescription("Serve search, execute and screenshot instead of one tool per action."),
      ),
    },
    Effect.fn("Cli.mcp")(function* ({ codeMode }) {
      const surfaces = yield* Effect.promise(() => import("./surfaces.ts"))
      const server = codeMode ? surfaces.codeModeLayer(version) : surfaces.mcpLayer(version)
      return yield* Layer.launch(server.pipe(Layer.provide(phone))).pipe(
        Effect.provideService(PhoneApproval, refuseAll),
      )
    }),
  ).pipe(
    Command.withDescription(
      "Serve the phone on stdio MCP. Gated actions are refused unless allowlisted; there is no approval over MCP.",
    ),
  )

  const config = Command.make("config", {}, () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const exists = yield* fs.exists(path)
      const loaded = exists ? yield* loadConfig(path).pipe(Effect.option) : Option.none()
      yield* Console.log(
        JSON.stringify(
          {
            path,
            exists,
            valid: Option.isSome(loaded),
            receipts: Option.isSome(loaded) ? receiptsPath(loaded.value) : undefined,
            example,
          },
          null,
          2,
        ),
      )
    }),
  ).pipe(Command.withDescription("Show where the config lives, whether it parses, and an example."))

  const commands = [
    cli(status, { render: text }),
    cli(doctor, {
      render: ({ ok, checks }) =>
        [
          ok ? "ok" : "problems found",
          ...checks.map(
            (c) =>
              `${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail}${c.fix === undefined ? "" : `\n  fix: ${c.fix}`}`,
          ),
        ].join("\n"),
    }),
    shot,
    cli(listElements, { name: "list-elements", render: text }),
    cli(waitFor, { name: "wait-for", positional: ["text"], render: action }),
    cli(tap, { positional: ["x", "y"], render: action }),
    cli(tapElement, { name: "tap-element", positional: ["text"], render: action }),
    cli(longPress, { name: "long-press", positional: ["x", "y"], render: action }),
    cli(swipe, { render: action }),
    cli(typeText, { name: "type-text", positional: ["text"], render: action }),
    cli(pressButton, { name: "press-button", positional: ["button"], render: action }),
    cli(listApps, { name: "list-apps", render: text }),
    cli(launchApp, { name: "launch-app", positional: ["app"], render: action }),
    cli(terminateApp, { name: "terminate-app", positional: ["app"], render: action }),
    cli(openUrl, { name: "open-url", positional: ["url"], render: action }),
    cli(scrollCollect, { name: "scroll-collect", render: action }),
    cli(batch, { render: action }),
    cli(listDevices, { name: "list-devices", render: text }),
    cli(selectDevice, { name: "select-device", positional: ["device"], render: action }),
    mcp,
    config,
  ] as const

  const root = Command.make("ratphone").pipe(
    Command.withDescription(
      "Drive one attached iPhone through iphone-control, with an approval gate and receipts. Set RATPHONE_CONFIG or use --config PATH.",
    ),
    Command.withSubcommands(commands),
  )
  return yield* Command.runWith(root, { version })(args)
})

program.pipe(
  Effect.provide(NodeServices.layer),
  Effect.scoped,
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      const error = Option.getOrUndefined(Cause.findErrorOption(cause))
      const shown = Schema.is(Schema.Struct({ _tag: Schema.String }))(error)
        ? error
        : { _tag: "Defect", message: Cause.pretty(cause) }
      console.error(JSON.stringify(shown, null, 2))
      process.exitCode = 1
    }),
  ),
  NodeRuntime.runMain,
)
