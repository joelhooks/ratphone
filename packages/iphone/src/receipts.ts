import { Context, Effect, FileSystem, Layer, Ref, Schema } from "effect"
import type { BatchStep } from "./schemas.ts"

export const Outcome = Schema.Literals(["ok", "refused", "failed", "interrupted", "defect"])

export const Receipt = Schema.Struct({
  at: Schema.String,
  capability: Schema.String,
  target: Schema.String,
  surface: Schema.String,
  outcome: Outcome,
  failure: Schema.optional(Schema.String),
  ms: Schema.Int,
})
export type Receipt = typeof Receipt.Type

const encodeLine = Schema.encodeSync(Schema.fromJsonString(Receipt))

export class Receipts extends Context.Service<
  Receipts,
  { readonly record: (receipt: Receipt) => Effect.Effect<void> }
>()("@ratphone/iphone/Receipts") {
  static readonly memory = (ref: Ref.Ref<readonly Receipt[]>) =>
    Layer.succeed(Receipts, Receipts.of({ record: (receipt) => Ref.update(ref, (all) => [...all, receipt]) }))

  static readonly file = (path: string) =>
    Layer.effect(
      Receipts,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        return Receipts.of({
          record: Effect.fn("Receipts.record")(function* (receipt) {
            yield* fs
              .writeFileString(path, `${encodeLine(receipt)}\n`, { flag: "a", mode: 0o600 })
              .pipe(
                Effect.catch((error) =>
                  Effect.logWarning("ratphone could not write a receipt", { path, error: error.message }),
                ),
              )
          }),
        })
      }),
    )
}

const clip = (value: string, max = 60) => {
  const flat = value.replace(/\s+/gu, " ").trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

export const redactUrl = (url: string) => {
  const trimmed = url.trim()
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1]?.toLowerCase()
  if (scheme === undefined) return "<no scheme>"
  if (scheme === "http" || scheme === "https") {
    try {
      return `${scheme}://${new URL(trimmed).hostname}/…`
    } catch {
      return `${scheme}:<unparsed>`
    }
  }
  if (scheme === "prefs" || scheme === "app-prefs") {
    const root = /root=([A-Za-z0-9_]*)/i.exec(trimmed)?.[1]
    return root === undefined ? `${scheme}:…` : `${scheme}:root=${root}…`
  }
  return `${scheme}:<redacted>`
}

const stepTarget = (step: BatchStep): string => {
  switch (step.tool) {
    case "type_text":
      return `type_text(${step.text.length} chars${step.submit === true ? ", submit" : ""})`
    case "open_url":
      return `open_url(${redactUrl(step.url)})`
    case "launch_app":
    case "terminate_app":
      return `${step.tool}(${clip(step.app, 40)})`
    case "tap_element":
      return `tap_element(${clip(step.text, 30)})`
    default:
      return step.tool
  }
}

export const targets = {
  point: (input: { readonly x: number; readonly y: number }) => `${input.x},${input.y}`,
  swipe: (input: {
    readonly fromX: number
    readonly fromY: number
    readonly toX: number
    readonly toY: number
  }) => `${input.fromX},${input.fromY}→${input.toX},${input.toY}`,
  label: (text: string) => clip(text),
  typed: (input: { readonly text: string; readonly submit?: boolean | undefined }) =>
    `${input.text.length} chars${input.submit === true ? ", submit" : ""}`,
  url: redactUrl,
  app: (app: string) => clip(app, 80),
  batch: (steps: readonly BatchStep[]) => clip(steps.map(stepTarget).join("; "), 240),
  device: (device: string) => (device.length > 12 ? `${device.slice(0, 8)}…` : device),
}
