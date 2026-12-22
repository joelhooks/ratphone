import { Context, Effect, Schema } from "effect"
import { PolicyRefused } from "./errors.ts"
import type { BatchStep } from "./schemas.ts"

export const Allowlist = Schema.Struct({
  urls: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Exact URLs, or prefixes ending in *, that may open without approval",
    }),
  ),
  apps: Schema.optionalKey(Schema.Array(Schema.String)),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  devices: Schema.optionalKey(Schema.Array(Schema.String)),
  submit: Schema.optionalKey(Schema.Boolean),
  coordinates: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "Let tap, long_press and swipe run by screen position without approval",
    }),
  ),
})
export type Allowlist = typeof Allowlist.Type

export const protectedApps: ReadonlyArray<{ readonly bundleId: string; readonly name: string }> = [
  { bundleId: "com.apple.mobilephone", name: "Phone" },
  { bundleId: "com.apple.MobileSMS", name: "Messages" },
  { bundleId: "com.apple.facetime", name: "FaceTime" },
  { bundleId: "com.apple.AppStore", name: "App Store" },
  { bundleId: "com.apple.Passbook", name: "Wallet" },
  { bundleId: "com.apple.mobilemail", name: "Mail" },
  { bundleId: "com.apple.MobileAddressBook", name: "Contacts" },
]

export const sensitiveLabels: readonly string[] = [
  ...protectedApps.map(({ name }) => name),
  "Send",
  "Call",
  "FaceTime Audio",
  "Message",
  "Buy",
  "Pay",
  "Purchase",
  "Subscribe",
  "Get",
  "Install",
  "Sign Out",
  "Log Out",
  "Delete Account",
  "Erase All Content and Settings",
  "Erase iPhone",
  "Apple Pay",
  "Apple Account",
]

const sensitivePrefsRoots = [
  "apple_account",
  "account_settings",
  "castle",
  "messages",
  "facetime",
  "phone",
  "passbook",
  "wallet",
  "store",
  "itunes",
]
const sensitiveHosts = [
  "apps.apple.com",
  "itunes.apple.com",
  "buy.itunes.apple.com",
  "facetime.apple.com",
  "pay.apple.com",
]

export type Verdict =
  | { readonly kind: "allow" }
  | {
      readonly kind: "gate"
      readonly reason: string
      readonly list: keyof Allowlist
      readonly value: string
    }

const allow: Verdict = { kind: "allow" }
const gate = (list: keyof Allowlist, value: string, reason: string): Verdict => ({
  kind: "gate",
  list,
  reason,
  value,
})

const lower = (value: string) => value.trim().toLowerCase()

export const schemeOf = (url: string) => /^\s*([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase()

const hostOf = (url: string) => {
  try {
    return new URL(url.trim()).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

const prefsRootOf = (url: string) => {
  const rest = url.trim().slice(url.trim().indexOf(":") + 1)
  const root = /root=([^&/#]*)/i.exec(rest)?.[1] ?? rest.split(/[&/#?]/u)[0] ?? ""
  return { root: root.toLowerCase(), resets: /reset|erase/i.test(rest) }
}

export const urlVerdict = (url: string): Verdict => {
  const scheme = schemeOf(url)
  if (scheme === "http" || scheme === "https") {
    const host = hostOf(url)
    if (host === undefined) return gate("urls", url, "The URL does not parse.")
    return sensitiveHosts.some((h) => host === h || host.endsWith(`.${h}`))
      ? gate("urls", url, `${host} opens the App Store, Apple Pay or FaceTime.`)
      : allow
  }
  if (scheme === "prefs" || scheme === "app-prefs") {
    const { root, resets } = prefsRootOf(url)
    if (resets) return gate("urls", url, "Settings reset and erase pages are gated.")
    return sensitivePrefsRoots.includes(root)
      ? gate("urls", url, `Settings page ${root} controls accounts, messages, calls or payments.`)
      : allow
  }
  return gate(
    "urls",
    url,
    scheme === undefined
      ? "The URL has no scheme."
      : `The ${scheme}: scheme opens an app that can call, message, pay or buy.`,
  )
}

export const appVerdict = (app: string): Verdict => {
  const wanted = lower(app)
  const hit = protectedApps.find(({ bundleId, name }) => lower(bundleId) === wanted || lower(name) === wanted)
  return hit === undefined ? allow : gate("apps", app, `${hit.name} can call, message, pay, buy or sign out.`)
}

const words = (value: string) =>
  lower(value)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ")

export const labelVerdict = (text: string, match: "auto" | "exact" | "contains" | undefined): Verdict => {
  const wanted = words(text)
  if (wanted === "") return gate("labels", text, "An empty label taps by kind or index alone.")
  const hit = sensitiveLabels.find((label) => {
    const candidate = words(label)
    if (candidate === wanted) return true
    if (` ${wanted} `.includes(` ${candidate} `)) return true
    return match !== "exact" && candidate.includes(wanted)
  })
  return hit === undefined
    ? allow
    : gate(
        "labels",
        text,
        `“${text}” can reach the ${hit} control, which may call, message, pay or sign out.`,
      )
}

export const submitVerdict = (submit: boolean | undefined): Verdict =>
  submit === true ? gate("submit", "submit", "Return can send a message or a form.") : allow

export const coordinatesVerdict: Verdict = gate(
  "coordinates",
  "coordinates",
  "A tap, long press or swipe by screen position presses whatever is under the point, including Send, Buy or Sign Out.",
)

export const deviceVerdict = (device: string): Verdict =>
  gate("devices", device, "Switching devices changes which phone every caller controls.")

export const permits = (verdict: Verdict, list: Allowlist): boolean => {
  if (verdict.kind === "allow") return true
  if (verdict.list === "submit") return list.submit === true
  if (verdict.list === "coordinates") return list.coordinates === true
  const value = verdict.value.trim()
  return (list[verdict.list] ?? []).some((entry) => {
    if (verdict.list !== "urls") return lower(entry) === lower(value)
    return entry.endsWith("*") ? value.startsWith(entry.slice(0, -1)) : entry === value
  })
}

export const stepVerdict = (step: BatchStep): Verdict => {
  switch (step.tool) {
    case "open_url":
      return urlVerdict(step.url)
    case "launch_app":
      return appVerdict(step.app)
    case "tap_element":
      return labelVerdict(step.text, step.match)
    case "type_text":
      return submitVerdict(step.submit)
    case "tap":
    case "long_press":
    case "swipe":
      return coordinatesVerdict
    default:
      return allow
  }
}

export const batchVerdict = (steps: readonly BatchStep[], list: Allowlist): Verdict =>
  steps.map(stepVerdict).find((verdict) => !permits(verdict, list)) ?? allow

export interface ApprovalRequest {
  readonly capability: string
  readonly target: string
  readonly reason: string
  readonly list: keyof Allowlist
}

export const refuse = (request: ApprovalRequest) =>
  new PolicyRefused({
    capability: request.capability,
    target: request.target,
    reason: request.reason,
    fix:
      request.list === "submit"
        ? "Type without submit and press Return yourself, or set `allow.submit` in the ratphone config."
        : request.list === "coordinates"
          ? "Use `tap_element` with an exact label, or `scroll_collect` to scroll; set `allow.coordinates` in the ratphone config only for a phone you watch."
          : `Ask the phone's owner to add the exact target to \`allow.${request.list}\` in the ratphone config, or approve it once with the CLI from an interactive terminal.`,
  })

export interface PhoneApprovalService {
  readonly approve: (request: ApprovalRequest) => Effect.Effect<void, PolicyRefused>
}

export const refuseAll: PhoneApprovalService = { approve: (request) => Effect.fail(refuse(request)) }

export const PhoneApproval = Context.Reference<PhoneApprovalService>("@ratphone/iphone/PhoneApproval", {
  defaultValue: () => refuseAll,
})
