import { Context, Effect, Layer, Ref } from "effect"
import { IphoneControl, type DaemonResult, type DaemonTool } from "./port.ts"

export const fakeUdid = "00000000-0000AAAA0000BBBB"
export const fakeImage =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AKp//2Q=="

const homeApps = [
  "Clock",
  "Notes",
  "Calendar",
  "Weather",
  "Settings",
  "Messages",
  "Phone",
  "FaceTime",
  "App Store",
  "Wallet",
]
const bundles: Record<string, string> = {
  Clock: "com.apple.mobiletimer",
  Notes: "com.apple.mobilenotes",
  Calendar: "com.apple.mobilecal",
  Weather: "com.apple.weather",
  Settings: "com.apple.Preferences",
  Messages: "com.apple.MobileSMS",
  Phone: "com.apple.mobilephone",
  FaceTime: "com.apple.facetime",
  "App Store": "com.apple.AppStore",
  Wallet: "com.apple.Passbook",
}

export interface FakeCall {
  readonly tool: DaemonTool
  readonly args: Readonly<Record<string, unknown>>
}

interface FakeState {
  readonly connected: boolean
  readonly daemonUp: boolean
  readonly alert: string | undefined
  readonly foreground: string
  readonly calls: readonly FakeCall[]
}

export class FakePhone extends Context.Service<
  FakePhone,
  {
    readonly calls: Effect.Effect<readonly FakeCall[]>
    readonly foreground: Effect.Effect<string>
    readonly set: (
      patch: Partial<Pick<FakeState, "connected" | "daemonUp" | "alert" | "foreground">>,
    ) => Effect.Effect<void>
  }
>()("@ratphone/iphone/FakePhone") {}

const ok = (text: string, extra?: Partial<DaemonResult>): DaemonResult => ({ isError: false, text, ...extra })
const error = (text: string): DaemonResult => ({ isError: true, text })

const elements = (foreground: string) =>
  foreground === "com.apple.springboard"
    ? homeApps.map((label, i) => ({
        type: "Icon",
        label,
        x: 30 + (i % 4) * 100,
        y: 300 + Math.floor(i / 4) * 100,
        width: 72,
        height: 95,
      }))
    : [{ type: "StaticText", label: foreground, x: 20, y: 60, width: 300, height: 40 }]

const respond = (
  state: FakeState,
  tool: DaemonTool,
  args: Readonly<Record<string, unknown>>,
): [DaemonResult, Partial<FakeState>] => {
  if (!state.daemonUp) return [error("Can't reach the daemon (connection refused); nothing was done."), {}]
  if (tool === "iphone_list_devices")
    return [
      ok(
        `1 connected, automatic:\n\u2192 controlled Test Phone (iPhone0,0 iOS 0.0, ${fakeUdid}) auto-unlock passcode not set`,
      ),
      {},
    ]
  if (tool === "iphone_status")
    return [
      ok(
        `Control: native\nLocked: unlocked\nForeground app: ${state.foreground}\nScreen: 430x932 points\nDaemon: ${state.connected ? "Ready" : "Phone not connected"}`,
      ),
      {},
    ]
  if (!state.connected) return [error("No device connected: plug it in with a data cable and unlock it"), {}]
  const alertNote =
    state.alert === undefined ? "" : `\nNote: a system alert is on screen: \u201c${state.alert}\u201d`
  const then = args["then"] === "screenshot" ? { image: { mimeType: "image/jpeg", data: fakeImage } } : {}
  switch (tool) {
    case "iphone_screenshot":
      return [
        ok("Screenshot 430x932", {
          image: { mimeType: "image/jpeg", data: fakeImage, caption: "full screen" },
        }),
        {},
      ]
    case "iphone_list_elements":
      return [ok("elements", { structured: { elements: elements(state.foreground), truncated: false } }), {}]
    case "iphone_wait_for":
      return [error(`No element containing "${String(args["text"])}" appeared within 1 s`), {}]
    case "iphone_tap_element": {
      const text = String(args["text"])
      if (state.alert !== undefined) return [ok(`Tapped "${text}"${alertNote}`), {}]
      const hit = elements(state.foreground).find((e) => e.label.toLowerCase() === text.toLowerCase())
      if (hit === undefined) return [ok(`Not found: no element matches "${text}"`), {}]
      return [ok(`Tapped Icon "${hit.label}"`, then), { foreground: bundles[hit.label] ?? hit.label }]
    }
    case "iphone_launch_app": {
      const app = String(args["app"])
      return [ok(`Launched ${app}${alertNote}`, then), { foreground: bundles[app] ?? app }]
    }
    case "iphone_press_button":
      return args["button"] === "home"
        ? [ok("Pressed home", then), { foreground: "com.apple.springboard" }]
        : [ok(`Pressed ${String(args["button"])}`, then), {}]
    case "iphone_list_apps":
      return [
        ok(
          Object.entries(bundles)
            .map(([name, id]) => `${name}  ${id}`)
            .join("\n"),
        ),
        {},
      ]
    default:
      return [ok(`Done ${tool}${alertNote}`, then), {}]
  }
}

export const fakeLayer = (initial?: Partial<Omit<FakeState, "calls">>) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const state = yield* Ref.make<FakeState>({
        connected: true,
        daemonUp: true,
        alert: undefined,
        foreground: "com.apple.springboard",
        calls: [],
        ...initial,
      })
      const control = IphoneControl.of({
        transport: "local",
        call: (tool, args) =>
          Ref.modify(state, (current) => {
            const [result, patch] = respond(current, tool, args)
            return [result, { ...current, ...patch, calls: [...current.calls, { tool, args }] }]
          }),
      })
      const phone = FakePhone.of({
        calls: Ref.get(state).pipe(Effect.map((s) => s.calls)),
        foreground: Ref.get(state).pipe(Effect.map((s) => s.foreground)),
        set: (patch) => Ref.update(state, (s) => ({ ...s, ...patch })),
      })
      return Context.make(IphoneControl, control).pipe(Context.add(FakePhone, phone))
    }),
  )
