import { Schema } from "effect"

const Coordinate = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 4096 })).annotate({
  description: "Screen points from the top left, the same as screenshot pixels",
})
const Seconds = (maximum: number, description: string) =>
  Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum })).annotate({ description })
const Count = (minimum: number, maximum: number, description: string) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum })).annotate({ description })
const Text = (maximum: number, description: string) =>
  Schema.String.check(Schema.isMaxLength(maximum)).annotate({ description })

export const After = Schema.Literals(["none", "elements", "screenshot"]).annotate({
  description:
    "After the action wait for the screen to settle and return it: elements (up to 80) or a screenshot",
})
export const Match = Schema.Literals(["auto", "exact", "contains"]).annotate({
  description: "auto tries an exact label first, then a substring",
})
export const Direction = Schema.Literals(["down", "up"])
export const Button = Schema.Literals(["home", "lock", "volume_up", "volume_down"])

export const Point = { x: Coordinate, y: Coordinate }
const after = { after: Schema.optionalKey(After) }

export const TapInput = Schema.Struct({
  ...Point,
  count: Schema.optionalKey(Count(1, 10, "Taps in one gesture; 2 is a double tap")),
  ...after,
})
export const TapElementInput = Schema.Struct({
  text: Text(200, "The element's label or name"),
  kind: Schema.optionalKey(Text(40, "Element type such as Button, Cell or SearchField")),
  index: Schema.optionalKey(Count(0, 50, "Which match to tap, from 0")),
  match: Schema.optionalKey(Match),
  scroll: Schema.optionalKey(Direction.annotate({ description: "Scroll to look for an off-screen element" })),
  maxScrolls: Schema.optionalKey(Count(1, 15, "Scroll limit when scroll is set")),
  ...after,
})
export const LongPressInput = Schema.Struct({
  ...Point,
  seconds: Schema.optionalKey(Seconds(10, "Seconds to hold, default 1")),
  ...after,
})
export const SwipeInput = Schema.Struct({
  fromX: Coordinate,
  fromY: Coordinate,
  toX: Coordinate,
  toY: Coordinate,
  seconds: Schema.optionalKey(Seconds(5, "Swipe duration, default 0.3")),
  hold: Schema.optionalKey(Seconds(3, "Seconds to hold before moving, for drags")),
  ...after,
})
export const TypeTextInput = Schema.Struct({
  text: Text(2000, "Text to type into the focused field. Never recorded in receipts."),
  submit: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Press Return afterwards. Gated: Return can send a message." }),
  ),
  replace: Schema.optionalKey(Schema.Boolean.annotate({ description: "Replace the field's contents" })),
  ...after,
})
export const PressButtonInput = Schema.Struct({ button: Button, ...after })
export const AppInput = Schema.Struct({
  app: Text(200, "Bundle id such as com.apple.mobilenotes, or a display name"),
  ...after,
})
export const OpenUrlInput = Schema.Struct({
  url: Text(2048, "https address or URL scheme"),
  ...after,
})
export const WaitForInput = Schema.Struct({
  text: Text(200, "Visible text to wait for"),
  kind: Schema.optionalKey(Text(40, "Element type")),
  match: Schema.optionalKey(Match),
  state: Schema.optionalKey(Schema.Literals(["appeared", "disappeared"])),
  timeout: Schema.optionalKey(Seconds(30, "Seconds to wait, default 5")),
})
export const ScreenshotInput = Schema.Struct({
  x: Schema.optionalKey(Coordinate),
  y: Schema.optionalKey(Coordinate),
  width: Schema.optionalKey(Coordinate),
  height: Schema.optionalKey(Coordinate),
})
export const ListElementsInput = Schema.Struct({
  filter: Schema.optionalKey(Text(100, "Only elements whose type or text contains this")),
  limit: Schema.optionalKey(Count(1, 300, "Maximum elements, default 150")),
})
export const ScrollCollectInput = Schema.Struct({
  scroll: Schema.optionalKey(Direction),
  maxScrolls: Schema.optionalKey(Count(1, 15, "Scroll limit, default 8")),
  limit: Schema.optionalKey(Count(1, 150, "Row limit, default 150")),
  until: Schema.optionalKey(Text(200, "Stop when this text is visible")),
  filter: Schema.optionalKey(Text(100, "Collect only rows containing this")),
})
export const ListAppsInput = Schema.Struct({
  includeSystem: Schema.optionalKey(Schema.Boolean.annotate({ description: "Also list system apps" })),
})
export const SelectDeviceInput = Schema.Struct({
  device: Text(100, "UDID, device name or auto"),
})
export const NoInput = Schema.Struct({})

const step = <const Tool extends string, Fields extends Schema.Struct.Fields>(tool: Tool, fields: Fields) =>
  Schema.Struct({ tool: Schema.Literal(tool), ...fields })
const withoutAfter = <F extends Schema.Struct.Fields>(fields: F) =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => key !== "after")) as Omit<F, "after">

export const BatchStep = Schema.Union([
  step("tap", withoutAfter(TapInput.fields)),
  step("tap_element", withoutAfter(TapElementInput.fields)),
  step("long_press", withoutAfter(LongPressInput.fields)),
  step("swipe", withoutAfter(SwipeInput.fields)),
  step("type_text", withoutAfter(TypeTextInput.fields)),
  step("press_button", withoutAfter(PressButtonInput.fields)),
  step("launch_app", withoutAfter(AppInput.fields)),
  step("terminate_app", withoutAfter(AppInput.fields)),
  step("open_url", withoutAfter(OpenUrlInput.fields)),
  step("wait_for", WaitForInput.fields),
  step("wait", { seconds: Seconds(5, "Pause between steps") }),
])
export type BatchStep = typeof BatchStep.Type
export const BatchInput = Schema.Struct({
  steps: Schema.Array(BatchStep).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ...after,
})

export const Element = Schema.Struct({
  type: Schema.String,
  label: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.String),
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
})
export type Element = typeof Element.Type

export const Image = Schema.Struct({
  mimeType: Schema.String,
  data: Schema.String.annotate({ description: "Base64 image bytes" }),
  caption: Schema.optionalKey(Schema.String),
})
export type Image = typeof Image.Type

export const ActionResult = Schema.Struct({
  text: Schema.String,
  elements: Schema.optionalKey(Schema.Array(Element)),
  screenshot: Schema.optionalKey(Image),
})
export type ActionResult = typeof ActionResult.Type

export const Screenshot = Schema.Struct({
  text: Schema.String,
  screenshot: Image,
})

export const Elements = Schema.Struct({
  text: Schema.String,
  elements: Schema.Array(Element),
  truncated: Schema.optionalKey(Schema.Boolean),
})

export const Status = Schema.Struct({
  text: Schema.String,
  ready: Schema.Boolean,
  locked: Schema.optionalKey(Schema.String),
  foregroundApp: Schema.optionalKey(Schema.String),
  screen: Schema.optionalKey(Schema.String),
  daemon: Schema.optionalKey(Schema.String),
})

export const App = Schema.Struct({ name: Schema.String, bundleId: Schema.String })
export const Apps = Schema.Struct({ text: Schema.String, apps: Schema.Array(App) })

export const Device = Schema.Struct({
  name: Schema.String,
  detail: Schema.String,
  udid: Schema.String,
  controlled: Schema.Boolean,
})
export type Device = typeof Device.Type
export const Devices = Schema.Struct({ text: Schema.String, devices: Schema.Array(Device) })

export const Check = Schema.Struct({
  name: Schema.String,
  ok: Schema.Boolean,
  detail: Schema.String,
  fix: Schema.optionalKey(Schema.String),
})
export const Doctor = Schema.Struct({ ok: Schema.Boolean, checks: Schema.Array(Check) })
