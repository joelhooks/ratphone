import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { Allowlist, PhoneSettings, Receipts } from "@ratphone/iphone"
import { layer as mcpControlLayer, TransportConfig } from "@ratphone/iphone/mcp-adapter"
import { Effect, FileSystem, Layer, Schema } from "effect"
import { ChildProcessSpawner } from "effect/process"

export const RatphoneConfig = Schema.Struct({
  transport: TransportConfig,
  device: Schema.optionalKey(
    Schema.String.annotate({
      description: "UDID of the phone this config may drive. Actions refuse any other phone.",
    }),
  ),
  allow: Schema.optionalKey(Allowlist),
  receipts: Schema.optionalKey(
    Schema.String.annotate({ description: "JSONL receipt log path; ~ expands to home" }),
  ),
})
export type RatphoneConfig = typeof RatphoneConfig.Type

export class ConfigInvalid extends Schema.TaggedError<ConfigInvalid>()("ConfigInvalid", {
  path: Schema.String,
  message: Schema.String,
  fix: Schema.String,
}) {}

export const defaultConfigPath = () => join(homedir(), ".config", "ratphone", "config.json")
export const defaultReceiptsPath = () => join(homedir(), ".local", "state", "ratphone", "receipts.jsonl")

const expand = (path: string) =>
  path === "~"
    ? homedir()
    : path.startsWith("~/")
      ? join(homedir(), path.slice(2))
      : isAbsolute(path)
        ? path
        : resolve(path)

export const example: RatphoneConfig = {
  transport: { kind: "ssh", host: "phone-user@phone-host", command: "/opt/homebrew/bin/iphone-control" },
  device: "00000000-0000AAAA0000BBBB",
  allow: { urls: [], apps: [], labels: [], submit: false },
}

const decodeConfig = Schema.decodeUnknownEffect(Schema.fromJsonString(RatphoneConfig))

export const loadConfig = Effect.fn("Ratphone.loadConfig")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem
  const fix = `Create ${path} with mode 600, for example: ${JSON.stringify(example)}`
  const text = yield* fs
    .readFileString(path)
    .pipe(Effect.mapError((error) => new ConfigInvalid({ path, message: error.message, fix })))
  return yield* decodeConfig(text).pipe(
    Effect.mapError((error) => new ConfigInvalid({ path, message: error.message, fix })),
  )
})

export const receiptsPath = (config: RatphoneConfig) =>
  config.receipts === undefined ? defaultReceiptsPath() : expand(config.receipts)

const receiptsLayer = (path: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = path.slice(0, path.lastIndexOf("/"))
      yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 }).pipe(Effect.ignore)
    }),
  ).pipe(Layer.provideMerge(Receipts.file(path)))

export const phoneLayer = (config: RatphoneConfig, version: string) =>
  Layer.mergeAll(
    mcpControlLayer(config.transport, version),
    receiptsLayer(receiptsPath(config)),
    Layer.succeed(
      PhoneSettings,
      PhoneSettings.of({
        allow: config.allow ?? {},
        ...(config.device === undefined ? {} : { device: config.device }),
      }),
    ),
  )

export type PhoneLayerRequirements = FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
