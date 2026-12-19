import { describe, expect, it } from "@effect/vitest"
import * as Arbitrary from "effect/Arbitrary"
import { devicesOf, failureOf, type DaemonTool } from "../src/index.ts"
import { pick, word } from "./arbitraries.ts"

const hex = pick(["0", "8", "A", "c", "F", "1"])
const udid = Arbitrary.array(hex, { minLength: 24, maxLength: 24 }).pipe(
  Arbitrary.map((chars) => `${chars.slice(0, 8).join("")}-${chars.slice(8).join("")}`),
)
const tool = pick([
  "iphone_tap",
  "iphone_tap_element",
  "iphone_type_text",
  "iphone_open_url",
  "iphone_batch",
  "iphone_status",
])

describe("reading iphone-control results", () => {
  it.prop(
    "every device line round-trips its name, UDID and controlled mark",
    {
      devices: Arbitrary.array(
        Arbitrary.all({ name: word, owner: word, udid, controlled: pick(["yes", "no"]) }),
        { minLength: 1, maxLength: 4 },
      ),
    },
    ({ devices }) => {
      const text = [
        `${devices.length} connected, automatic:`,
        ...devices.map(
          (d) =>
            `${d.controlled === "yes" ? "\u2192 controlled " : "  "}${d.owner}\u2019s ${d.name} (iPhone15,3 iOS 27.3, ${d.udid}) auto-unlock passcode not set`,
        ),
      ].join("\n")
      expect(devicesOf(text).map((d) => [d.name, d.udid, d.controlled])).toEqual(
        devices.map((d) => [`${d.owner}\u2019s ${d.name}`, d.udid, d.controlled === "yes"]),
      )
    },
  )

  it.prop(
    "a daemon error never reads as success and keeps the daemon's words",
    { tool, words: Arbitrary.array(word, { minLength: 1, maxLength: 8 }) },
    ({ tool, words }) => {
      const text = words.join(" ")
      const failure = failureOf(tool as DaemonTool, "ssh", { isError: true, text })
      expect(failure).toBeDefined()
      expect(JSON.stringify(failure)).toContain(text)
    },
  )

  it.prop(
    "an alert reported after an action becomes AlertBlocking with the alert's own text",
    { tool, alert: Arbitrary.array(word, { minLength: 1, maxLength: 6 }) },
    ({ tool, alert }) => {
      const text = alert.join(" ")
      const failure = failureOf(tool as DaemonTool, "local", {
        isError: false,
        text: `Tapped "x"\nNote: a system alert is on screen: \u201c${text}\u201d`,
      })
      expect(failure?._tag === "AlertBlocking" && failure.alert).toBe(text)
    },
  )
})
