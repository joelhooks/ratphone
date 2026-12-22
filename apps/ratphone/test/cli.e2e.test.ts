import { spawn, spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createInterface } from "node:readline"
import { describe, expect, it } from "@effect/vitest"

const bundle = fileURLToPath(new URL("../dist/ratphone.mjs", import.meta.url))
const fake = fileURLToPath(new URL("./fixtures/fake-iphone-control.mjs", import.meta.url))

const workspace = (allow: Record<string, unknown> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "ratphone-e2e-"))
  chmodSync(fake, 0o755)
  const config = join(dir, "config.json")
  writeFileSync(
    config,
    JSON.stringify({
      transport: { kind: "local", command: fake },
      device: "00000000-0000AAAA0000BBBB",
      allow: { urls: ["sms:+15555550100"], ...allow },
      receipts: join(dir, "receipts.jsonl"),
    }),
  )
  const log = join(dir, "calls.log")
  writeFileSync(log, "")
  return { dir, config, log, env: { ...process.env, FAKE_IPHONE_LOG: log } }
}

const cli = (ws: ReturnType<typeof workspace>, ...args: string[]) =>
  spawnSync(process.execPath, [bundle, "--config", ws.config, ...args], { env: ws.env, encoding: "utf8" })

const session = (ws: ReturnType<typeof workspace>, ...args: string[]) => {
  const child = spawn(process.execPath, [bundle, "--config", ws.config, "mcp", ...args], { env: ws.env })
  const lines = createInterface({ input: child.stdout })
  const waiting = new Map<number, (value: unknown) => void>()
  lines.on("line", (line) => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message)
  })
  let next = 0
  const request = (method: string, params?: unknown) =>
    new Promise<any>((resolve) => {
      const id = next++
      waiting.set(id, resolve)
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
    })
  const open = async () => {
    await request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "e2e", version: "0" },
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`)
  }
  return { request, open, close: () => child.kill() }
}

describe("ratphone bundle", () => {
  it("projects contracts to commands that reach the daemon and refuses gated targets before any call", () => {
    const ws = workspace()
    const status = cli(ws, "status")
    expect(status.status).toBe(0)
    expect(status.stdout).toContain("Daemon: Ready")

    const refused = cli(ws, "open-url", "tel:+15555550111")
    expect(refused.status).toBe(1)
    expect(JSON.parse(refused.stderr)).toMatchObject({ _tag: "PolicyRefused", target: "tel:<redacted>" })

    const allowed = cli(ws, "open-url", "sms:+15555550100")
    expect(allowed.status).toBe(0)
    expect(readFileSync(ws.log, "utf8").trim().split("\n")).toEqual([
      "iphone_status",
      "iphone_list_devices",
      "iphone_open_url",
    ])
    const receipts = readFileSync(join(ws.dir, "receipts.jsonl"), "utf8")
    expect(receipts).not.toContain("5555550111")
    expect(receipts).not.toContain("5555550100")
  })

  it("serves every contract over MCP with screenshots as image content", async () => {
    const ws = workspace()
    const mcp = session(ws)
    try {
      await mcp.open()
      const tools = await mcp.request("tools/list")
      expect(tools.result.tools.map((t: { name: string }) => t.name)).toHaveLength(19)
      const shot = await mcp.request("tools/call", { name: "screenshot", arguments: {} })
      expect(shot.result.content.map((c: { type: string }) => c.type)).toEqual(["image", "text"])
      const tap = await mcp.request("tools/call", {
        name: "tap",
        arguments: { x: 10, y: 20, after: "screenshot" },
      })
      expect(tap.result.isError).toBe(true)
      expect(tap.result.content[0].text).toContain("PolicyRefused")
      expect(readFileSync(ws.log, "utf8").split("\n")).not.toContain("iphone_tap")
      const gated = await mcp.request("tools/call", {
        name: "launch_app",
        arguments: { app: "com.apple.MobileSMS" },
      })
      expect(gated.result.isError).toBe(true)
      expect(gated.result.content[0].text).toContain("PolicyRefused")
      expect(readFileSync(ws.log, "utf8")).not.toContain("iphone_launch_app")
    } finally {
      mcp.close()
    }
  })

  it("runs a raw tap over MCP once the config allows coordinates, with its screenshot as image content", async () => {
    const ws = workspace({ coordinates: true })
    const mcp = session(ws)
    try {
      await mcp.open()
      const tap = await mcp.request("tools/call", {
        name: "tap",
        arguments: { x: 10, y: 20, after: "screenshot" },
      })
      expect(tap.result.content.map((c: { type: string }) => c.type)).toEqual(["text", "image"])
    } finally {
      mcp.close()
    }
  })

  it("serves code mode as search, execute and a direct screenshot", async () => {
    const ws = workspace()
    const mcp = session(ws, "--code-mode")
    try {
      await mcp.open()
      const tools = await mcp.request("tools/list")
      expect(tools.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
        "execute",
        "screenshot",
        "search",
      ])
      const run = await mcp.request("tools/call", {
        name: "execute",
        arguments: { code: "const s = await tools.status({}); return s.ready" },
      })
      expect(run.result.content[0].text).toContain('"result":true')
    } finally {
      mcp.close()
    }
  })
})
