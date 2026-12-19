import { Context, Schema } from "effect"
import type { Effect } from "effect"
import type { DaemonUnavailable } from "./errors.ts"
import type { Image } from "./schemas.ts"

export const DaemonTool = Schema.Literals([
  "iphone_status",
  "iphone_screenshot",
  "iphone_list_elements",
  "iphone_wait_for",
  "iphone_tap",
  "iphone_tap_element",
  "iphone_long_press",
  "iphone_swipe",
  "iphone_type_text",
  "iphone_press_button",
  "iphone_list_apps",
  "iphone_launch_app",
  "iphone_terminate_app",
  "iphone_open_url",
  "iphone_scroll_collect",
  "iphone_batch",
  "iphone_list_devices",
  "iphone_select_device",
])
export type DaemonTool = typeof DaemonTool.Type

export interface DaemonResult {
  readonly isError: boolean
  readonly text: string
  readonly image?: Image | undefined
  readonly structured?: unknown
}

export type Transport = "local" | "ssh"

export interface IphoneControlService {
  readonly transport: Transport
  readonly call: (
    tool: DaemonTool,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<DaemonResult, DaemonUnavailable>
}

export class IphoneControl extends Context.Service<IphoneControl, IphoneControlService>()(
  "@ratphone/iphone/IphoneControl",
) {}
