#!/usr/bin/env node
import { appendFileSync } from "node:fs"
import { createInterface } from "node:readline"

const log = process.env.FAKE_IPHONE_LOG
const udid = "00000000-0000AAAA0000BBBB"
const jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2Q=="
const names = [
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
]
const text = (value) => ({ type: "text", text: value })
const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`)
const call = (name, args) => {
  if (log) appendFileSync(log, `${name}\n`)
  switch (name) {
    case "iphone_status":
      return {
        content: [
          text(
            "Control: native\nLocked: unlocked\nForeground app: com.apple.springboard\nScreen: 430x932 points\nDaemon: Ready",
          ),
        ],
      }
    case "iphone_list_devices":
      return { content: [text(`1 connected:\n\u2192 controlled Test Phone (iPhone0,0 iOS 0.0, ${udid})`)] }
    case "iphone_screenshot":
      return {
        content: [
          text("430x932 points"),
          { type: "image", data: jpeg, mimeType: "image/jpeg" },
          text("full screen"),
        ],
      }
    default:
      return {
        content: [
          text(`Done ${name}`),
          ...(args?.then === "screenshot" ? [{ type: "image", data: jpeg, mimeType: "image/jpeg" }] : []),
        ],
      }
  }
}

if (process.argv[2] !== "mcp") process.exit(2)
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line)
  if (message.id === undefined) return
  if (message.method === "initialize")
    return reply(message.id, {
      protocolVersion: message.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "fake-iphone-control", version: "0" },
    })
  if (message.method === "tools/list")
    return reply(message.id, { tools: names.map((name) => ({ name, inputSchema: { type: "object" } })) })
  if (message.method === "tools/call")
    return reply(message.id, call(message.params.name, message.params.arguments))
  return reply(message.id, {})
})
