import { describe, expect, it } from "@effect/vitest"
import { Effect, Exit, Layer, Ref } from "effect"
import * as Arbitrary from "effect/Arbitrary"
import { FakePhone, fakeLayer, fakeUdid } from "../src/fake.ts"
import {
  launchApp,
  longPress,
  openUrl,
  PhoneSettings,
  pressButton,
  Receipts,
  status,
  swipe,
  tap,
  tapElement,
  typeText,
  type Allowlist,
  type Receipt,
} from "../src/index.ts"
import { number, pick, secretText, word } from "./arbitraries.ts"

const safeApps = {
  Clock: "com.apple.mobiletimer",
  Notes: "com.apple.mobilenotes",
  Calendar: "com.apple.mobilecal",
  Weather: "com.apple.weather",
} as const
const home = "com.apple.springboard"

type Command =
  | { readonly kind: "tapApp"; readonly label: keyof typeof safeApps }
  | { readonly kind: "tapProtected"; readonly label: string }
  | { readonly kind: "launch"; readonly label: keyof typeof safeApps }
  | { readonly kind: "launchProtected"; readonly app: string }
  | { readonly kind: "home" }
  | { readonly kind: "openGated"; readonly url: string }
  | { readonly kind: "openSafe"; readonly url: string }
  | { readonly kind: "type"; readonly text: string; readonly submit: boolean }
  | { readonly kind: "status" }
  | { readonly kind: "alert"; readonly text: string }
  | { readonly kind: "dismiss" }
  | {
      readonly kind: "rawTouch"
      readonly touch: "tap" | "long_press" | "swipe"
      readonly x: number
      readonly y: number
    }

const command: Arbitrary.Arbitrary<Command> = Arbitrary.all({
  kind: pick([
    "tapApp",
    "tapProtected",
    "launch",
    "launchProtected",
    "home",
    "openGated",
    "openSafe",
    "type",
    "status",
    "alert",
    "dismiss",
    "rawTouch",
  ]),
  touch: pick(["tap", "long_press", "swipe"]),
  x: pick(["0", "40", "120", "300"]),
  label: pick(["Clock", "Notes", "Calendar", "Weather"]),
  protectedLabel: pick(["Messages", "Phone", "FaceTime", "App Store", "Wallet"]),
  protectedApp: pick(["com.apple.MobileSMS", "Phone", "facetime", "com.apple.AppStore", "Wallet"]),
  scheme: pick(["tel", "sms", "facetime", "itms-apps"]),
  n: number,
  w: word,
  text: secretText,
  submit: pick(["yes", "no"]),
}).pipe(
  Arbitrary.map((g): Command => {
    switch (g.kind) {
      case "tapApp":
      case "launch":
        return { kind: g.kind, label: g.label }
      case "tapProtected":
        return { kind: "tapProtected", label: g.protectedLabel }
      case "launchProtected":
        return { kind: "launchProtected", app: g.protectedApp }
      case "openGated":
        return { kind: "openGated", url: `${g.scheme}:${g.n}` }
      case "openSafe":
        return { kind: "openSafe", url: `https://${g.w}.example/${g.w}` }
      case "type":
        return { kind: "type", text: g.text, submit: g.submit === "yes" }
      case "alert":
        return { kind: "alert", text: `${g.w} Would Like to Send You Notifications` }
      case "rawTouch":
        return { kind: "rawTouch", touch: g.touch, x: Number(g.x), y: Number(g.x) + 100 }
      default:
        return { kind: g.kind }
    }
  }),
)

interface Model {
  readonly foreground: string
  readonly alert: boolean
  readonly phoneCalls: number
  readonly receipts: readonly Receipt["outcome"][]
}

const touch = (model: Model, outcome: Receipt["outcome"], foreground = model.foreground): Model => ({
  ...model,
  foreground,
  phoneCalls: model.phoneCalls + (outcome === "refused" ? 0 : 2),
  receipts: [...model.receipts, outcome],
})

const expect_ = (model: Model, cmd: Command): Model => {
  switch (cmd.kind) {
    case "tapApp":
      return model.alert || model.foreground !== home
        ? touch(model, "failed")
        : touch(model, "ok", safeApps[cmd.label])
    case "launch":
      return touch(model, model.alert ? "failed" : "ok", safeApps[cmd.label])
    case "home":
      return touch(model, "ok", home)
    case "openSafe":
      return touch(model, model.alert ? "failed" : "ok")
    case "type":
      return cmd.submit ? touch(model, "refused") : touch(model, model.alert ? "failed" : "ok")
    case "tapProtected":
    case "launchProtected":
    case "openGated":
    case "rawTouch":
      return touch(model, "refused")
    case "status":
      return { ...model, phoneCalls: model.phoneCalls + 1, receipts: [...model.receipts, "ok"] }
    case "alert":
      return { ...model, alert: true }
    case "dismiss":
      return { ...model, alert: false }
  }
}

const run = (cmd: Command) =>
  Effect.gen(function* () {
    const phone = yield* FakePhone
    switch (cmd.kind) {
      case "tapApp":
        return yield* tapElement.handler({ text: cmd.label }).pipe(Effect.exit, Effect.asVoid)
      case "tapProtected":
        return yield* tapElement.handler({ text: cmd.label }).pipe(Effect.exit, Effect.asVoid)
      case "launch":
        return yield* launchApp.handler({ app: cmd.label }).pipe(Effect.exit, Effect.asVoid)
      case "launchProtected":
        return yield* launchApp.handler({ app: cmd.app }).pipe(Effect.exit, Effect.asVoid)
      case "home":
        return yield* pressButton.handler({ button: "home" }).pipe(Effect.exit, Effect.asVoid)
      case "openGated":
      case "openSafe":
        return yield* openUrl.handler({ url: cmd.url }).pipe(Effect.exit, Effect.asVoid)
      case "type":
        return yield* typeText
          .handler({ text: cmd.text, submit: cmd.submit })
          .pipe(Effect.exit, Effect.asVoid)
      case "status":
        return yield* status.handler({}).pipe(Effect.exit, Effect.asVoid)
      case "alert":
        return yield* phone.set({ alert: cmd.text })
      case "dismiss":
        return yield* phone.set({ alert: undefined })
      case "rawTouch": {
        const point = { x: cmd.x, y: cmd.y }
        const raw = {
          tap: () => tap.handler(point),
          long_press: () => longPress.handler(point),
          swipe: () => swipe.handler({ fromX: cmd.x, fromY: cmd.y, toX: cmd.x, toY: cmd.x }),
        }[cmd.touch]
        return yield* raw().pipe(Effect.exit, Effect.asVoid)
      }
    }
  })

const harness = (receipts: Ref.Ref<readonly Receipt[]>, allow: Allowlist = {}, device: string = fakeUdid) =>
  Layer.mergeAll(
    fakeLayer(),
    Receipts.memory(receipts),
    Layer.succeed(PhoneSettings, PhoneSettings.of({ allow, device })),
  )

describe("phone capabilities against the fake daemon", () => {
  it.effect.prop(
    "every call leaves one receipt, refused calls never reach the phone, and the front app follows the model",
    { commands: Arbitrary.array(command, { minLength: 1, maxLength: 25 }) },
    ({ commands }) =>
      Effect.gen(function* () {
        const receipts = yield* Ref.make<readonly Receipt[]>([])
        yield* Effect.gen(function* () {
          const phone = yield* FakePhone
          let model: Model = { foreground: home, alert: false, phoneCalls: 0, receipts: [] }
          for (const cmd of commands) {
            yield* run(cmd)
            model = expect_(model, cmd)
            const recorded = yield* Ref.get(receipts)
            expect(recorded.map((r) => r.outcome)).toEqual(model.receipts)
            expect((yield* phone.calls).length).toBe(model.phoneCalls)
            expect(yield* phone.foreground).toBe(model.foreground)
          }
        }).pipe(Effect.provide(harness(receipts)))
        const log = JSON.stringify(yield* Ref.get(receipts))
        for (const cmd of commands) if (cmd.kind === "type") expect(log).not.toContain(cmd.text)
        for (const cmd of commands)
          if (cmd.kind === "openGated") expect(log).not.toContain(cmd.url.slice(cmd.url.indexOf(":") + 1))
      }),
  )

  it.effect.prop(
    "an action on any phone other than the pinned device fails before it is sent",
    { label: pick(["Clock", "Notes", "Calendar"]), other: word },
    ({ label, other }) =>
      Effect.gen(function* () {
        const receipts = yield* Ref.make<readonly Receipt[]>([])
        const [exit, calls] = yield* Effect.gen(function* () {
          const phone = yield* FakePhone
          const exit = yield* tapElement.handler({ text: label }).pipe(Effect.exit)
          return [exit, yield* phone.calls] as const
        }).pipe(Effect.provide(harness(receipts, {}, `${other}-0000`)))
        expect(Exit.isFailure(exit) && JSON.stringify(exit.cause).includes("WrongDevice")).toBe(true)
        expect(calls.map((c) => c.tool)).toEqual(["iphone_list_devices"])
      }),
  )

  it.effect(
    "a raw tap runs only when the config allows coordinates, and its refusal names the exact-label path",
    () =>
      Effect.gen(function* () {
        const receipts = yield* Ref.make<readonly Receipt[]>([])
        const refused = yield* tap
          .handler({ x: 120, y: 240 })
          .pipe(Effect.provide(harness(receipts)), Effect.flip)
        expect(refused._tag).toBe("PolicyRefused")
        expect(refused._tag === "PolicyRefused" && refused.fix).toContain("tap_element")
        const allowed = yield* tap
          .handler({ x: 120, y: 240 })
          .pipe(Effect.provide(harness(receipts, { coordinates: true })))
        expect(allowed.text).toContain("Done iphone_tap")
      }),
  )

  it.effect("an allowlisted gated target runs, and an approval refusal names its fix", () =>
    Effect.gen(function* () {
      const receipts = yield* Ref.make<readonly Receipt[]>([])
      const url = "sms:+15555550100"
      const allowed = yield* openUrl.handler({ url }).pipe(Effect.provide(harness(receipts, { urls: [url] })))
      expect(allowed.text).toContain("Done iphone_open_url")
      const refused = yield* openUrl
        .handler({ url: "sms:+15555550199" })
        .pipe(Effect.provide(harness(receipts, { urls: [url] })), Effect.flip)
      expect(refused._tag).toBe("PolicyRefused")
      expect(refused._tag === "PolicyRefused" && refused.fix).toContain("allow.urls")
    }),
  )
})
