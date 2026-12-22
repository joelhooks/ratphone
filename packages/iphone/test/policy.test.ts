import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import * as Arbitrary from "effect/Arbitrary"
import {
  appVerdict,
  batchVerdict,
  labelVerdict,
  permits,
  protectedApps,
  urlVerdict,
  type BatchStep,
} from "../src/index.ts"
import { casing, number, pick, word } from "./arbitraries.ts"

const callingSchemes = pick([
  "tel",
  "telprompt",
  "sms",
  "mms",
  "facetime",
  "facetime-audio",
  "imessage",
  "itms-apps",
  "shoebox",
  "whatsapp",
  "mailto",
])
const storeHosts = pick(["apps.apple.com", "itunes.apple.com", "facetime.apple.com", "pay.apple.com"])
const safeSteps = Arbitrary.all({ x: word, kind: pick(["home", "url", "app", "label", "type"]) }).pipe(
  Arbitrary.map(({ x, kind }): BatchStep => {
    switch (kind) {
      case "home":
        return { tool: "press_button", button: "home" }
      case "url":
        return { tool: "open_url", url: `https://${x}.example/${x}` }
      case "app":
        return { tool: "launch_app", app: "com.apple.mobilenotes" }
      case "label":
        return { tool: "tap_element", text: `${x} Notes`, match: "exact" }
      default:
        return { tool: "type_text", text: x }
    }
  }),
)
const gatedSteps = Arbitrary.all({
  n: number,
  kind: pick(["url", "app", "submit", "label", "tap", "long_press", "swipe"]),
}).pipe(
  Arbitrary.map(({ n, kind }): BatchStep => {
    switch (kind) {
      case "url":
        return { tool: "open_url", url: `sms:${n}` }
      case "app":
        return { tool: "launch_app", app: "Messages" }
      case "submit":
        return { tool: "type_text", text: n, submit: true }
      case "tap":
        return { tool: "tap", x: 10, y: 20 }
      case "long_press":
        return { tool: "long_press", x: 10, y: 20 }
      case "swipe":
        return { tool: "swipe", fromX: 10, fromY: 400, toX: 10, toY: 100 }
      default:
        return { tool: "tap_element", text: "Send" }
    }
  }),
)

describe("approval policy", () => {
  it.prop(
    "calling, messaging, store and wallet URL schemes are gated in any case until the exact URL is allowlisted",
    { scheme: callingSchemes, target: number, cased: casing },
    ({ scheme, target, cased }) => {
      const url = `${cased(scheme)}:${target}`
      const verdict = urlVerdict(url)
      expect(verdict.kind).toBe("gate")
      expect(permits(verdict, {})).toBe(false)
      expect(permits(verdict, { urls: [`${scheme}:${target}9`] })).toBe(false)
      expect(permits(verdict, { urls: [url] })).toBe(true)
    },
  )

  it.prop(
    "ordinary https pages open freely and store, FaceTime and Apple Pay hosts are gated",
    { host: word, store: storeHosts, path: word },
    ({ host, store, path }) => {
      expect(urlVerdict(`https://${host}.example/${path}?q=${path}`).kind).toBe("allow")
      expect(urlVerdict(`https://${store}/${path}`).kind).toBe("gate")
    },
  )

  it.prop(
    "protected apps are gated by bundle id or display name in any case; other apps are not",
    {
      index: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
      cased: casing,
      other: word,
    },
    ({ index, cased, other }) => {
      const app = protectedApps[index]
      if (app === undefined) return
      expect(appVerdict(cased(app.bundleId)).kind).toBe("gate")
      expect(appVerdict(cased(app.name)).kind).toBe("gate")
      expect(appVerdict(`com.example.${other}`).kind).toBe("allow")
    },
  )

  it.prop(
    "a batch is gated exactly when one of its steps is gated, wherever that step sits",
    {
      before: Arbitrary.array(safeSteps, { maxLength: 8 }),
      after: Arbitrary.array(safeSteps, { maxLength: 8 }),
      gated: Arbitrary.array(gatedSteps, { maxLength: 1 }),
    },
    ({ before, after, gated }) => {
      const verdict = batchVerdict([...before, ...gated, ...after], {})
      expect(verdict.kind).toBe(gated.length === 0 ? "allow" : "gate")
    },
  )

  it("a fragment of a sensitive label is gated unless matching is exact", () => {
    expect(labelVerdict("Sen", "auto").kind).toBe("gate")
    expect(labelVerdict("Sen", "exact").kind).toBe("allow")
    expect(labelVerdict("Call Mom", "exact").kind).toBe("gate")
    expect(labelVerdict("Clock", "auto").kind).toBe("allow")
    expect(labelVerdict("", "auto").kind).toBe("gate")
  })
})
