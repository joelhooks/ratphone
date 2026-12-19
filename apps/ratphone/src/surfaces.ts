import { toCodeMode } from "@rat-stack/capability/code-mode"
import { layerSubprocess } from "@rat-stack/capability/sandbox-node"
import { Sandbox } from "@rat-stack/capability/sandbox-port"
import { toToolkit } from "@rat-stack/capability/toolkit"
import {
  batch,
  capabilities,
  launchApp,
  listApps,
  listDevices,
  listElements,
  longPress,
  openUrl,
  pressButton,
  scrollCollect,
  screenshot,
  status,
  swipe,
  tap,
  tapElement,
  terminateApp,
  typeText,
  waitFor,
  type ActionResult,
  type Image,
} from "@ratphone/iphone"
import { Effect, Layer, Logger, Result, Semaphore } from "effect"
import { McpProtocol, McpServer, Toolkit } from "effect/ai"
import type { McpSchema } from "effect/ai"
import { Base64 } from "effect/encoding"

export const instructions =
  "Operates one attached iPhone. Look first with list_elements or screenshot; screenshot pixels are tap points. Prefer tap_element for anything with text. Calls, messages, purchases, payments, sign-out pages and tel:/sms:/facetime: URLs are refused unless the owner allowlisted the exact target. Every call leaves a local receipt without typed text."

const protocols = [
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_06_18,
  McpProtocol.v2025_03_26,
  McpProtocol.v2024_11_05,
] as const

const imageBlock = (image: Image): McpSchema.ContentBlock[] => {
  const bytes = Base64.decode(image.data)
  return Result.isSuccess(bytes) ? [{ type: "image", data: bytes.success, mimeType: image.mimeType }] : []
}

const actionContent = (result: ActionResult): McpSchema.ContentBlock[] => [
  { type: "text", text: result.text },
  ...(result.screenshot === undefined ? [] : imageBlock(result.screenshot)),
  ...(result.screenshot?.caption === undefined
    ? []
    : [{ type: "text" as const, text: result.screenshot.caption }]),
]

export const direct = toToolkit(capabilities)

export const mcpLayer = (version: string) =>
  McpServer.layerStdio({
    name: "ratphone",
    version,
    protocols,
    instructions,
    registrations: McpServer.toolkit(direct.toolkit, {
      content: {
        screenshot: ({ text, screenshot: image }) => [
          ...imageBlock(image),
          { type: "text", text: [text, image.caption].filter(Boolean).join("\n") },
        ],
        wait_for: actionContent,
        tap: actionContent,
        tap_element: actionContent,
        long_press: actionContent,
        swipe: actionContent,
        type_text: actionContent,
        press_button: actionContent,
        launch_app: actionContent,
        terminate_app: actionContent,
        open_url: actionContent,
        scroll_collect: actionContent,
        batch: actionContent,
      },
    }).pipe(Layer.provide(direct.layer)),
  }).pipe(Layer.provide(Layer.succeed(Logger.LogToStderr, true)))

export const guestCapabilities = [
  status,
  listElements,
  waitFor,
  tap,
  tapElement,
  longPress,
  swipe,
  typeText,
  pressButton,
  listApps,
  launchApp,
  terminateApp,
  openUrl,
  scrollCollect,
  batch,
  listDevices,
] as const

export const limits = { maxCodeBytes: 16_384, maxOutputBytes: 32_768 - 512, maxToolCalls: 24 }

export const codeMode = toCodeMode(guestCapabilities, {
  ...limits,
  declarations: "signatures",
  notes: [
    "Each tools.<name>(input) call drives the real phone and returns its result. Inputs and results match the direct MCP tools.",
    'Use after: "elements" to read the screen after an action. Screenshots are too large for a program\'s output: call the separate screenshot tool instead.',
    "Gated actions (calls, messages, purchases, sign-out, tel:/sms:/facetime: URLs) fail with PolicyRefused. Do not retry them with other wording.",
  ],
})

const sandboxLayer = Layer.effect(
  Sandbox,
  Effect.gen(function* () {
    const sandbox = yield* Sandbox
    const slots = yield* Semaphore.make(1)
    return Sandbox.of({ run: (...args) => slots.withPermit(sandbox.run(...args)) })
  }),
).pipe(Layer.provide(layerSubprocess({ ...limits, timeout: "180 seconds" })))

const look = toToolkit([screenshot] as const)

export const codeModeLayer = (version: string) =>
  McpServer.layerStdio({
    name: "ratphone-code",
    version,
    protocols,
    instructions: `${instructions} Search discovers phone tools; execute runs a short program that calls them. Use the screenshot tool to look.`,
    registrations: Layer.mergeAll(
      McpServer.toolkit(codeMode.toolkit).pipe(Layer.provide(codeMode.layer), Layer.provide(sandboxLayer)),
      McpServer.toolkit(look.toolkit, {
        content: {
          screenshot: ({ text, screenshot: image }) => [
            ...imageBlock(image),
            { type: "text", text: [text, image.caption].filter(Boolean).join("\n") },
          ],
        },
      }).pipe(Layer.provide(look.layer)),
    ),
  }).pipe(
    Layer.provide(Layer.succeed(Toolkit.RecordToolArguments, false)),
    Layer.provide(Layer.succeed(Logger.LogToStderr, true)),
  )
