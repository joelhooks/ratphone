import { defineContract } from "@rat-stack/capability/define"
import { PhoneFailure } from "./errors.ts"
import {
  ActionResult,
  AppInput,
  Apps,
  BatchInput,
  Devices,
  Doctor,
  Elements,
  ListAppsInput,
  ListElementsInput,
  LongPressInput,
  NoInput,
  OpenUrlInput,
  PressButtonInput,
  Screenshot,
  ScreenshotInput,
  ScrollCollectInput,
  SelectDeviceInput,
  Status,
  SwipeInput,
  TapElementInput,
  TapInput,
  TypeTextInput,
  WaitForInput,
} from "./schemas.ts"

const failure = PhoneFailure
const read = { readOnly: true, idempotent: true, openWorld: true } as const
const act = { readOnly: false, openWorld: true } as const

export const statusContract = defineContract("status", {
  description: "Show whether the phone is ready, locked, which app is in front and the screen size.",
  input: NoInput,
  output: Status,
  failure,
  annotations: read,
})

export const doctorContract = defineContract("doctor", {
  description:
    "Check each layer: transport to the control host, the daemon, the phone and the pinned device. Each failed check names a fix.",
  input: NoInput,
  output: Doctor,
  failure,
  annotations: read,
})

export const screenshotContract = defineContract("screenshot", {
  description:
    "Capture the screen as a JPEG. Pixels equal tap points. Pass x, y, width and height together to zoom into a region.",
  input: ScreenshotInput,
  output: Screenshot,
  failure,
  annotations: read,
})

export const listElementsContract = defineContract("list_elements", {
  description:
    "List on-screen elements with text: type, label, centre point and size. Cheaper than a screenshot.",
  input: ListElementsInput,
  output: Elements,
  failure,
  annotations: read,
})

export const waitForContract = defineContract("wait_for", {
  description: "Wait until visible text appears or disappears. Fails with WaitTimedOut.",
  input: WaitForInput,
  output: ActionResult,
  failure,
  annotations: read,
})

export const tapContract = defineContract("tap", {
  description:
    "Tap a screen point. Needs approval unless the config allows coordinates; use tap_element for anything with text.",
  input: TapInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const tapElementContract = defineContract("tap_element", {
  description:
    "Tap an element by its text. Labels that reach calling, messaging, paying or signing out need approval.",
  input: TapElementInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const longPressContract = defineContract("long_press", {
  description:
    "Hold one finger on a point, for context menus and quick actions. Needs approval unless the config allows coordinates.",
  input: LongPressInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const swipeContract = defineContract("swipe", {
  description:
    "Swipe from one point to another. Needs approval unless the config allows coordinates; use scroll_collect, or tap_element with scroll, to look past the screen.",
  input: SwipeInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const typeTextContract = defineContract("type_text", {
  description:
    "Type into the focused field. It pastes through the phone's clipboard. submit presses Return and needs approval.",
  input: TypeTextInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const pressButtonContract = defineContract("press_button", {
  description: "Press home, lock, volume_up or volume_down.",
  input: PressButtonInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const listAppsContract = defineContract("list_apps", {
  description: "List installed apps with bundle ids. System apps need includeSystem.",
  input: ListAppsInput,
  output: Apps,
  failure,
  annotations: read,
})

export const launchAppContract = defineContract("launch_app", {
  description:
    "Bring an app to the front by bundle id or name. Phone, Messages, FaceTime, Mail, Contacts, App Store and Wallet need approval.",
  input: AppInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const terminateAppContract = defineContract("terminate_app", {
  description: "Force-quit an app.",
  input: AppInput,
  output: ActionResult,
  failure,
  annotations: { ...act, destructive: true, idempotent: true },
})

export const openUrlContract = defineContract("open_url", {
  description:
    "Open an https page or a Settings page. tel:, sms:, facetime: and other app schemes, App Store links and account Settings need approval.",
  input: OpenUrlInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const scrollCollectContract = defineContract("scroll_collect", {
  description: "Scroll a list and collect its text rows. Never taps.",
  input: ScrollCollectInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const batchContract = defineContract("batch", {
  description:
    "Run up to 20 steps in one call. Each step is checked by the same approval rules before any step runs.",
  input: BatchInput,
  output: ActionResult,
  failure,
  annotations: act,
})

export const listDevicesContract = defineContract("list_devices", {
  description: "List connected phones and mark the one being controlled.",
  input: NoInput,
  output: Devices,
  failure,
  annotations: read,
})

export const selectDeviceContract = defineContract("select_device", {
  description:
    "Switch which phone the daemon controls. Always needs approval: it changes the phone for every caller.",
  input: SelectDeviceInput,
  output: ActionResult,
  failure,
  annotations: { ...act, destructive: true },
})
