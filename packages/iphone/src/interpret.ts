import { Option, Schema } from "effect"
import {
  AlertBlocking,
  DaemonUnavailable,
  ElementNotFound,
  PhoneActionFailed,
  PhoneNotConnected,
  WaitTimedOut,
  type PhoneFailure,
} from "./errors.ts"
import type { DaemonResult, DaemonTool, Transport } from "./port.ts"
import { Element, type ActionResult, type Device } from "./schemas.ts"

const notConnected = /no device connected|device not connected|phone not connected|is not connected/i
const unreachable =
  /can't reach the daemon|connection closed|failed to reconnect|daemon health check timed out/i
const timedOut = /appeared within|disappeared within|did not disappear|timed out/i
const alertOnScreen = /system alert is on screen:\s*[“"]([^”"]*)[”"]?/i
const missed = /^(not found:|no element)|tapped nothing|completely covered/im

export const daemonFix = (transport: Transport) =>
  transport === "ssh"
    ? "Run `ratphone doctor`. Check ssh to the configured host and `iphone-control status` there."
    : "Run `ratphone doctor` and `iphone-control status` on this host."

export const failureOf = (
  tool: DaemonTool,
  transport: Transport,
  result: DaemonResult,
): PhoneFailure | undefined => {
  const message = result.text
  if (result.isError && notConnected.test(message))
    return new PhoneNotConnected({
      message,
      fix: "Plug the phone in with a data cable, unlock it and tap Trust, then run `ratphone status`.",
    })
  if (result.isError && unreachable.test(message))
    return new DaemonUnavailable({ transport, message, fix: daemonFix(transport) })
  if (result.isError && tool === "iphone_wait_for" && timedOut.test(message))
    return new WaitTimedOut({ message })
  if (result.isError) return new PhoneActionFailed({ tool, message })
  const alert = alertOnScreen.exec(message)
  if (alert !== null)
    return new AlertBlocking({
      alert: alert[1] ?? "",
      message,
      fix: "Look at the screen, then dismiss the alert with tap_element on one of its buttons.",
    })
  if ((tool === "iphone_tap_element" || tool === "iphone_batch") && missed.test(message))
    return new ElementNotFound({
      message,
      fix: "Run list_elements or screenshot first. Pass scroll to look past the visible screen.",
    })
  return undefined
}

const decodeElements = Schema.decodeUnknownOption(
  Schema.Struct({ elements: Schema.Array(Element), truncated: Schema.optional(Schema.Boolean) }),
)

export const elementsOf = (structured: unknown) => Option.getOrUndefined(decodeElements(structured))

export const actionResultOf = (result: DaemonResult): ActionResult => {
  const elements = elementsOf(result.structured)?.elements
  return {
    text: result.text,
    ...(elements === undefined ? {} : { elements }),
    ...(result.image === undefined ? {} : { screenshot: result.image }),
  }
}

export const fieldsOf = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text.split("\n").flatMap((line) => {
      const at = line.indexOf(":")
      return at > 0 ? [[line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()] as const] : []
    }),
  )

const bundleLine = /^(.*?)[\s(:\u2014-]+([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\)?\s*$/

export const appsOf = (text: string) =>
  text.split("\n").flatMap((line) => {
    const found = bundleLine.exec(line.trim())
    const name = found?.[1]?.trim()
    const bundleId = found?.[2]
    return name && bundleId ? [{ name, bundleId }] : []
  })

const deviceLine = /^\s*(\u2192\s*controlled\s+)?(.+?)\s+\(([^()]*),\s*([0-9A-Fa-f-]{20,})\)/

export const devicesOf = (text: string): readonly Device[] =>
  text.split("\n").flatMap((line) => {
    const found = deviceLine.exec(line)
    const [, controlled, name, detail, udid] = found ?? []
    return name && detail !== undefined && udid
      ? [{ name, detail, udid, controlled: controlled !== undefined }]
      : []
  })
