# ratphone

Drive one attached iPhone from an agent, with an approval gate and a receipt for every call.

ratphone is a [rat-stack](https://github.com/joelhooks/rat-stack) cartridge and a single-file client. It does not talk to the phone itself. It is an MCP client of [iphone-control](https://github.com/Derrors/iphone-control) (`iphone-control mcp`), which owns the phone through its daemon on the machine the phone is plugged into. ratphone reaches that machine by a local spawn or an ssh stdio transport, so nothing listens on the network.

```
agent ──MCP/CLI──▶ ratphone ──stdio (local or ssh)──▶ iphone-control mcp ──socket──▶ daemon ──USB──▶ iPhone
                      │
                      ├─ contracts (Effect Schema) ─ one per action
                      ├─ approval gate ─ refuses calls, messages, purchases, sign-out
                      └─ receipts ─ ~/.local/state/ratphone/receipts.jsonl
```

## Layout

| Path               | Job                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `packages/iphone`  | The cartridge. Contracts, handlers, the `IphoneControl` port, the MCP adapter, the gate, receipts and a fake daemon for tests. |
| `apps/ratphone`    | The client. Projects the same capabilities to the CLI, MCP and code-mode MCP, and bundles to `dist/ratphone.mjs`.              |
| `vendor/rat-stack` | The pinned rat-stack capability package. See [UPSTREAM.md](vendor/rat-stack/UPSTREAM.md).                                      |

## Capabilities

Every action is one contract (`packages/iphone/src/contracts.ts`) with Effect Schema input, output and failure. Each surface is a projection of the same list.

| Contract                                      | Does                                                    | Gate                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`, `doctor`                            | Phone and daemon state; per-layer health with fixes     | —                                                                                                                                                   |
| `screenshot`                                  | JPEG of the screen or a region; pixels equal tap points | —                                                                                                                                                   |
| `list_elements`, `wait_for`, `scroll_collect` | Read on-screen text                                     | —                                                                                                                                                   |
| `tap`, `long_press`, `swipe`                  | Touches by screen position                              | Always, unless `allow.coordinates` is true                                                                                                          |
| `press_button`                                | Hardware buttons                                        | —                                                                                                                                                   |
| `tap_element`                                 | Tap by text                                             | Labels that reach Send, Call, Buy, Pay, Subscribe, Sign Out, Erase, and the protected apps                                                          |
| `type_text`                                   | Type into the focused field                             | `submit: true` (Return can send)                                                                                                                    |
| `launch_app`, `terminate_app`, `list_apps`    | Apps                                                    | Launching Phone, Messages, FaceTime, Mail, Contacts, App Store, Wallet                                                                              |
| `open_url`                                    | https pages and Settings pages                          | Every scheme except http(s) and prefs; App Store, FaceTime and Apple Pay hosts; account, Messages, FaceTime, Phone, Wallet and reset Settings pages |
| `batch`                                       | Up to 20 steps                                          | Any gated step gates the whole batch before anything runs                                                                                           |
| `list_devices`, `select_device`               | Devices                                                 | `select_device` is always gated                                                                                                                     |

Failures are named: `DaemonUnavailable`, `PhoneNotConnected`, `AlertBlocking`, `ElementNotFound`, `WaitTimedOut`, `WrongDevice`, `PhoneActionFailed` and `PolicyRefused`. Each carries the daemon's words and a fix.

Action contracts take `after: "elements" | "screenshot"` to return the screen once it settles. Over MCP, screenshots are image content.

## Projections

- `ratphone mcp`: one MCP tool per contract.
- `ratphone mcp --code-mode`: `search` and `execute` over the actions, plus a direct `screenshot` tool, since images are too large for a program's output.
- `ratphone <command>`: `status`, `doctor`, `screenshot --out FILE`, `tap X Y`, `tap-element TEXT`, `swipe --fromX … --toY …`, `type-text TEXT`, `press-button home`, `open-url URL`, `launch-app APP`, `list-elements`, `list-devices`, `batch --steps JSON`, and the rest. `--json` prints the encoded output. `config` shows where the config lives.

## Configure

The config is a file, never flags or baked-in values: `~/.config/ratphone/config.json`, or `RATPHONE_CONFIG`, or `--config PATH`. Keep it mode 600.

```json
{
  "transport": {
    "kind": "ssh",
    "host": "phone-user@phone-host",
    "command": "/opt/homebrew/bin/iphone-control"
  },
  "device": "00000000-0000AAAA0000BBBB",
  "allow": { "urls": [], "apps": [], "labels": [], "devices": [], "submit": false, "coordinates": false },
  "receipts": "~/.local/state/ratphone/receipts.jsonl"
}
```

- `transport.kind` is `local` (spawn `iphone-control mcp` here) or `ssh` (run it on `host` with `BatchMode=yes`).
- `device` pins the phone. Every touching action first checks the daemon controls this UDID and fails with `WrongDevice` otherwise.
- `allow` lists exact targets the gate lets through without asking. A URL entry ending in `*` is a prefix. `submit` and `coordinates` are switches: `coordinates: true` lets `tap`, `long_press` and `swipe` run by screen position without approval. Leave it off for a phone nobody is watching.

## The gate

Gated actions are refused unless the exact target is in `allow`. Over MCP and code mode there is no approval path: the call fails with `PolicyRefused` and the phone is never contacted. From the CLI, a person at an interactive terminal can approve one call by typing `approve`. Without a TTY the CLI refuses too.

What the gate cannot catch, by design:

- **Coordinates, once allowed.** `tap`, `long_press` and `swipe` are refused unless `allow.coordinates` is true, because a point carries no meaning: a tap on the pixel of a Send button sends. Once the switch is on, the gate does not know what is under a point. Use `tap_element` with an exact label, and `scroll_collect` or `tap_element` with `scroll` to look past the screen.
- **Paths through allowed apps.** Settings, Safari, Notes and third-party apps can reach sharing sheets, accounts and purchases by ordinary taps. Opening Settings is allowed; tapping through it to sign out by coordinates is not detected.
- **Label tripwires are lists.** `tap_element` checks the requested text against a short list of risky labels and protected app names. Another wording, another language, or an icon without text passes.
- **https links that open apps.** Universal links (for example a messaging app's `https://` share link) open apps without a custom scheme. Only the App Store, FaceTime and Apple Pay hosts are gated.
- **Return without `submit`.** Typing a newline character is not `submit`.
- **The host.** Anyone with a shell on a host whose ssh key reaches the phone host can run `iphone-control` directly. The gate is a guard against agent mistakes, not a security boundary.

## Receipts

Every call, including refusals and failures, appends one JSON line: time, capability, a redacted target, surface (`cli`, `mcp`, `code-mode`), outcome and duration. Receipts never hold typed text (only its length), URL paths or queries, or the number after `tel:`, `sms:` and similar schemes. ratphone also asks iphone-control to mark typed text as secret, so its own logs show bullets.

## Install

```sh
pnpm install --frozen-lockfile
pnpm verify
version=0.1.0
install -d -m 700 ~/.local/lib/ratphone/clients/$version
install -m 700 apps/ratphone/dist/ratphone.mjs ~/.local/lib/ratphone/clients/$version/ratphone.mjs
node ~/.local/lib/ratphone/clients/$version/ratphone.mjs doctor
```

Register the MCP server with a stable absolute Node 24.18+ path:

```sh
claude mcp add --scope user phone -- /path/to/node ~/.local/lib/ratphone/clients/0.1.0/ratphone.mjs mcp
codex mcp add phone -- /path/to/node ~/.local/lib/ratphone/clients/0.1.0/ratphone.mjs mcp
```

## Rules for the phone host

ratphone is only a client. One iphone-control daemon owns a phone; never start a second one elsewhere. ratphone never runs `iphone-control setup`, `select`, `wifi`, `passcode` or `service`.

## Develop

```sh
pnpm install
pnpm verify      # check, build, test, lint, format and the vendor digest
```

Tests run against `src/fake.ts`, a fake daemon, and an end-to-end test drives the bundle against a fake `iphone-control mcp` server. No test needs a phone.

## License

MIT. iphone-control is a separate MIT project and is not bundled.
