import { CurrentSurface } from "@rat-stack/capability/authorize"
import { implement } from "@rat-stack/capability/implement"
import { Cause, Clock, Context, DateTime, Effect, Exit, Option } from "effect"
import {
  batchContract,
  doctorContract,
  launchAppContract,
  listAppsContract,
  listDevicesContract,
  listElementsContract,
  longPressContract,
  openUrlContract,
  pressButtonContract,
  screenshotContract,
  scrollCollectContract,
  selectDeviceContract,
  statusContract,
  swipeContract,
  tapContract,
  tapElementContract,
  terminateAppContract,
  typeTextContract,
  waitForContract,
} from "./contracts.ts"
import { PhoneActionFailed, WrongDevice, type PhoneFailure } from "./errors.ts"
import { actionResultOf, appsOf, daemonFix, devicesOf, elementsOf, failureOf, fieldsOf } from "./interpret.ts"
import {
  appVerdict,
  batchVerdict,
  coordinatesVerdict,
  deviceVerdict,
  labelVerdict,
  permits,
  PhoneApproval,
  submitVerdict,
  urlVerdict,
  type Allowlist,
  type Verdict,
} from "./policy.ts"
import { IphoneControl, type DaemonResult, type DaemonTool } from "./port.ts"
import { Receipts, targets, type Receipt } from "./receipts.ts"
import type { ActionResult, BatchStep } from "./schemas.ts"

export class PhoneSettings extends Context.Service<
  PhoneSettings,
  { readonly allow: Allowlist; readonly device?: string | undefined }
>()("@ratphone/iphone/PhoneSettings") {}

const snakeKey = (key: string) =>
  key === "after" ? "then" : key.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`)

export const daemonArgs = (input: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(input).flatMap(([key, value]) => (value === undefined ? [] : [[snakeKey(key), value]])),
  )

const stepArgs = (step: BatchStep) => {
  const { tool, ...rest } = step
  const args = daemonArgs(rest)
  return {
    tool: tool === "wait" ? "wait" : `iphone_${tool}`,
    ...(tool === "type_text" ? { ...args, secret: true } : args),
  }
}

const call = Effect.fn("Iphone.call")(function* (tool: DaemonTool, args: Readonly<Record<string, unknown>>) {
  const control = yield* IphoneControl
  const result = yield* control.call(tool, args)
  const failure = failureOf(tool, control.transport, result)
  if (failure !== undefined) return yield* Effect.fail(failure)
  return result
})

const checkDevice = Effect.fn("Iphone.checkDevice")(function* () {
  const { device } = yield* PhoneSettings
  if (device === undefined) return
  const listed = yield* call("iphone_list_devices", {})
  const controlled = devicesOf(listed.text).find((d) => d.controlled)
  if (controlled?.udid.toLowerCase() === device.toLowerCase()) return
  return yield* new WrongDevice({
    message:
      controlled === undefined
        ? "The daemon reports no controlled phone."
        : `The daemon controls ${controlled.name}, not the pinned device.`,
    fix: "Run `ratphone list-devices`. Fix `device` in the ratphone config, or ask the owner to select the phone on its host.",
  })
})

const outcomeOf = <A>(exit: Exit.Exit<A, PhoneFailure>): Pick<Receipt, "outcome" | "failure"> => {
  if (Exit.isSuccess(exit)) return { outcome: "ok" }
  const error = Cause.findErrorOption(exit.cause)
  if (Option.isSome(error))
    return error.value._tag === "PolicyRefused"
      ? { outcome: "refused", failure: "PolicyRefused" }
      : { outcome: "failed", failure: error.value._tag }
  return Cause.hasInterruptsOnly(exit.cause) ? { outcome: "interrupted" } : { outcome: "defect" }
}

const guarded = <A, R>(
  capability: string,
  target: string,
  verdict: (allow: Allowlist) => Verdict,
  run: Effect.Effect<A, PhoneFailure, R>,
  options: { readonly touchesPhone: boolean },
) =>
  Effect.gen(function* () {
    const settings = yield* PhoneSettings
    const receipts = yield* Receipts
    const surface = yield* CurrentSurface
    const started = yield* Clock.currentTimeMillis
    yield* Effect.annotateCurrentSpan({ "ratphone.target": target, "ratphone.surface": surface })
    const exit = yield* Effect.gen(function* () {
      const decided = verdict(settings.allow)
      if (decided.kind === "gate") {
        yield* Effect.annotateCurrentSpan({ "ratphone.verdict": "gate" })
        const approval = yield* PhoneApproval
        yield* approval.approve({ capability, target, reason: decided.reason, list: decided.list })
      }
      if (options.touchesPhone) yield* checkDevice()
      return yield* run
    }).pipe(Effect.exit)
    const finished = yield* Clock.currentTimeMillis
    yield* receipts.record({
      at: DateTime.formatIso(DateTime.makeUnsafe(started)),
      capability,
      target,
      surface,
      ms: Math.max(0, Math.round(finished - started)),
      ...outcomeOf(exit),
    })
    return yield* exit
  })

const allowAll = (): Verdict => ({ kind: "allow" })
const fixed = (verdict: Verdict) => (allow: Allowlist) => (permits(verdict, allow) ? allowAll() : verdict)

const action = (tool: DaemonTool, args: Record<string, unknown>) =>
  call(tool, args).pipe(Effect.map((result): ActionResult => actionResultOf(result)))

export const status = implement(
  statusContract,
  Effect.fn("Iphone.status")(function* () {
    return yield* guarded(
      "status",
      "",
      allowAll,
      call("iphone_status", {}).pipe(
        Effect.map(({ text }) => {
          const fields = fieldsOf(text)
          const daemon = fields.get("daemon")
          const optional = (key: string, value: string | undefined) =>
            value === undefined ? {} : { [key]: value }
          return {
            text,
            ready: daemon?.toLowerCase() === "ready",
            ...optional("locked", fields.get("locked")),
            ...optional("foregroundApp", fields.get("foreground app")),
            ...optional("screen", fields.get("screen")),
            ...optional("daemon", daemon),
          }
        }),
      ),
      { touchesPhone: false },
    )
  }),
)

export const screenshot = implement(
  screenshotContract,
  Effect.fn("Iphone.screenshot")(function* (input) {
    const region = input.x !== undefined || input.y !== undefined || input.width !== undefined
    return yield* guarded(
      "screenshot",
      region ? "region" : "full",
      allowAll,
      call("iphone_screenshot", daemonArgs(input)).pipe(
        Effect.flatMap(({ text, image }: DaemonResult) =>
          image === undefined
            ? Effect.fail(
                new PhoneActionFailed({ tool: "iphone_screenshot", message: `No image returned. ${text}` }),
              )
            : Effect.succeed({ text, screenshot: image }),
        ),
      ),
      { touchesPhone: false },
    )
  }),
)

export const listElements = implement(
  listElementsContract,
  Effect.fn("Iphone.list_elements")(function* (input) {
    return yield* guarded(
      "list_elements",
      input.filter === undefined ? "" : targets.label(input.filter),
      allowAll,
      call("iphone_list_elements", daemonArgs(input)).pipe(
        Effect.map(({ text, structured }) => {
          const parsed = elementsOf(structured)
          return {
            text,
            elements: parsed?.elements ?? [],
            ...(parsed?.truncated === undefined ? {} : { truncated: parsed.truncated }),
          }
        }),
      ),
      { touchesPhone: false },
    )
  }),
)

export const waitFor = implement(
  waitForContract,
  Effect.fn("Iphone.wait_for")(function* (input) {
    return yield* guarded(
      "wait_for",
      targets.label(input.text),
      allowAll,
      action("iphone_wait_for", daemonArgs(input)),
      {
        touchesPhone: false,
      },
    )
  }),
)

export const tap = implement(
  tapContract,
  Effect.fn("Iphone.tap")(function* (input) {
    return yield* guarded(
      "tap",
      targets.point(input),
      fixed(coordinatesVerdict),
      action("iphone_tap", daemonArgs(input)),
      {
        touchesPhone: true,
      },
    )
  }),
)

export const tapElement = implement(
  tapElementContract,
  Effect.fn("Iphone.tap_element")(function* (input) {
    return yield* guarded(
      "tap_element",
      targets.label(input.text),
      fixed(labelVerdict(input.text, input.match)),
      action("iphone_tap_element", daemonArgs(input)),
      { touchesPhone: true },
    )
  }),
)

export const longPress = implement(
  longPressContract,
  Effect.fn("Iphone.long_press")(function* (input) {
    return yield* guarded(
      "long_press",
      targets.point(input),
      fixed(coordinatesVerdict),
      action("iphone_long_press", daemonArgs(input)),
      {
        touchesPhone: true,
      },
    )
  }),
)

export const swipe = implement(
  swipeContract,
  Effect.fn("Iphone.swipe")(function* (input) {
    return yield* guarded(
      "swipe",
      targets.swipe(input),
      fixed(coordinatesVerdict),
      action("iphone_swipe", daemonArgs(input)),
      {
        touchesPhone: true,
      },
    )
  }),
)

export const typeText = implement(
  typeTextContract,
  Effect.fn("Iphone.type_text")(function* (input) {
    return yield* guarded(
      "type_text",
      targets.typed(input),
      fixed(submitVerdict(input.submit)),
      action("iphone_type_text", { ...daemonArgs(input), secret: true }),
      { touchesPhone: true },
    )
  }),
)

export const pressButton = implement(
  pressButtonContract,
  Effect.fn("Iphone.press_button")(function* (input) {
    return yield* guarded(
      "press_button",
      input.button,
      allowAll,
      action("iphone_press_button", daemonArgs(input)),
      {
        touchesPhone: true,
      },
    )
  }),
)

export const listApps = implement(
  listAppsContract,
  Effect.fn("Iphone.list_apps")(function* (input) {
    return yield* guarded(
      "list_apps",
      input.includeSystem === true ? "system" : "user",
      allowAll,
      call("iphone_list_apps", daemonArgs(input)).pipe(
        Effect.map(({ text }) => ({ text, apps: appsOf(text) })),
      ),
      { touchesPhone: false },
    )
  }),
)

export const launchApp = implement(
  launchAppContract,
  Effect.fn("Iphone.launch_app")(function* (input) {
    return yield* guarded(
      "launch_app",
      targets.app(input.app),
      fixed(appVerdict(input.app)),
      action("iphone_launch_app", daemonArgs(input)),
      { touchesPhone: true },
    )
  }),
)

export const terminateApp = implement(
  terminateAppContract,
  Effect.fn("Iphone.terminate_app")(function* (input) {
    return yield* guarded(
      "terminate_app",
      targets.app(input.app),
      allowAll,
      action("iphone_terminate_app", daemonArgs(input)),
      { touchesPhone: true },
    )
  }),
)

export const openUrl = implement(
  openUrlContract,
  Effect.fn("Iphone.open_url")(function* (input) {
    return yield* guarded(
      "open_url",
      targets.url(input.url),
      fixed(urlVerdict(input.url)),
      action("iphone_open_url", daemonArgs(input)),
      { touchesPhone: true },
    )
  }),
)

export const scrollCollect = implement(
  scrollCollectContract,
  Effect.fn("Iphone.scroll_collect")(function* (input) {
    return yield* guarded(
      "scroll_collect",
      input.scroll ?? "down",
      allowAll,
      action("iphone_scroll_collect", daemonArgs(input)),
      { touchesPhone: true },
    )
  }),
)

export const batch = implement(
  batchContract,
  Effect.fn("Iphone.batch")(function* (input) {
    return yield* guarded(
      "batch",
      targets.batch(input.steps),
      (allow) => batchVerdict(input.steps, allow),
      action("iphone_batch", { ...daemonArgs({ after: input.after }), steps: input.steps.map(stepArgs) }),
      { touchesPhone: true },
    )
  }),
)

export const listDevices = implement(
  listDevicesContract,
  Effect.fn("Iphone.list_devices")(function* () {
    return yield* guarded(
      "list_devices",
      "",
      allowAll,
      call("iphone_list_devices", {}).pipe(Effect.map(({ text }) => ({ text, devices: devicesOf(text) }))),
      { touchesPhone: false },
    )
  }),
)

export const selectDevice = implement(
  selectDeviceContract,
  Effect.fn("Iphone.select_device")(function* (input) {
    return yield* guarded(
      "select_device",
      targets.device(input.device),
      fixed(deviceVerdict(input.device)),
      action("iphone_select_device", daemonArgs(input)),
      { touchesPhone: false },
    )
  }),
)

const check = (name: string, ok: boolean, detail: string, fix?: string) => ({
  name,
  ok,
  detail,
  ...(ok || fix === undefined ? {} : { fix }),
})

const probe = Effect.fn("Iphone.doctor.probe")(function* () {
  const control = yield* IphoneControl
  const { device } = yield* PhoneSettings
  const statusResult = yield* control.call("iphone_status", {}).pipe(Effect.result)
  if (statusResult._tag === "Failure")
    return [check("transport", false, statusResult.failure.message, statusResult.failure.fix)]
  const fields = fieldsOf(statusResult.success.text)
  const daemon = fields.get("daemon") ?? "unknown"
  const checks = [
    check("transport", true, `Reached iphone-control over ${control.transport}.`),
    check("daemon", daemon.toLowerCase() === "ready", `Daemon: ${daemon}`, daemonFix(control.transport)),
    check(
      "phone",
      !statusResult.success.isError,
      statusResult.success.isError
        ? statusResult.success.text
        : `Locked: ${fields.get("locked") ?? "unknown"}`,
      "Plug the phone in, unlock it and tap Trust.",
    ),
  ]
  if (device === undefined) return [...checks, check("device", true, "No device is pinned in the config.")]
  const devices = yield* control
    .call("iphone_list_devices", {})
    .pipe(Effect.map(({ text }) => devicesOf(text)))
  const controlled = devices.find((d) => d.controlled)
  const matches = controlled?.udid.toLowerCase() === device.toLowerCase()
  return [
    ...checks,
    check(
      "device",
      matches,
      matches
        ? "The controlled phone is the pinned device."
        : "The controlled phone is not the pinned device.",
      "Fix `device` in the ratphone config, or ask the owner to select the phone on its host.",
    ),
  ]
})

export const doctor = implement(
  doctorContract,
  Effect.fn("Iphone.doctor")(function* () {
    return yield* guarded(
      "doctor",
      "",
      allowAll,
      probe().pipe(Effect.map((checks) => ({ ok: checks.every((c) => c.ok), checks }))),
      { touchesPhone: false },
    )
  }),
)

export const capabilities = [
  status,
  doctor,
  screenshot,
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
  selectDevice,
] as const
