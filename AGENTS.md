# Agent instructions

This file is the repo law. [README.md](README.md) explains the product. The patterns come from [rat-stack](https://github.com/joelhooks/rat-stack); read its `AGENTS.md`, `skills/add-a-capability` and `skills/test-behaviour` before substantial work.

## Stack

- pnpm `11.29.0` workspaces and Turborepo (`apps/*`, `packages/*`). Node `>=24.18.0`. Do not install with npm or Bun.
- Effect `4.2.0` and `@effect/platform-node` `4.2.0`. Read `packages/iphone/node_modules/effect/AGENTS.md` before writing Effect code.
- TypeScript `7.0.2` strict, `@yielded/effect-tsrs` `0.2.3` diagnostics (`scripts/effect-check.sh`), Oxlint `1.96.0`, Oxfmt `0.81.0`, Vitest `5.1.2` with `@effect/vitest`.
- `@rat-stack/capability` is vendored at a pinned commit. See `vendor/rat-stack/UPSTREAM.md`. Pins stay exact.

## Commands

- `pnpm install`
- `pnpm check`: typecheck, lint, Effect diagnostics, format check
- `pnpm test`: build, then run every Vitest suite
- `pnpm build`: bundle `apps/ratphone/dist/ratphone.mjs`
- `pnpm verify`: the full gate. Run it before claiming a change is ready.
- `pnpm format`: rewrite formatting

## Law

- One contract, every surface. Each phone action is a `defineContract` in `packages/iphone/src/contracts.ts` and one `implement` in `capabilities.ts`. The CLI, MCP and code-mode surfaces in `apps/ratphone/src` are projections of that list. Never add a command or tool that bypasses a capability's handler.
- Schemas are the contract. Inputs, outputs and failures are Effect Schema. Use `Schema.optionalKey` for optional input fields so the CLI projection sees literals as choices.
- The gate wraps every handler. A new action decides its verdict in `policy.ts` and records a receipt through `guarded`. Receipts never contain typed text, URL paths, queries or the target of a calling or messaging scheme.
- The cartridge talks to the phone only through the `IphoneControl` port. `mcp-adapter.ts` is the one production adapter; `fake.ts` serves tests.
- Every service operation is a span: `Effect.fn("Iphone.<operation>")`.
- Failures are named, keep the daemon's words, and say how to fix them.
- No comments in code. Put the reason in a name, a test, the commit message or the README.
- Public repo. No host names, UDIDs, phone numbers, Apple IDs, private paths or secrets. Use synthetic values such as `phone-user@phone-host` and `00000000-0000AAAA0000BBBB`.

## Tests

- Prefer properties (`it.prop`) and model tests (`it.effect.prop` over generated command histories with an independent model). Keep example tests for seams.
- No tautological or change-detector tests. Plant a bug before trusting a new property: it must fail.
- Tests never need a phone. Use `fakeLayer` or the fake `iphone-control` server in `apps/ratphone/test/fixtures`.

## Phone safety

- ratphone is only an MCP client of an existing iphone-control daemon. Never start a daemon, and never run `iphone-control setup`, `select`, `wifi`, `passcode` or `service` from this repo or its tests.
- Live checks use harmless apps (Clock, Notes, Calendar, Weather), Spotlight and Home. No messages, calls, purchases, payments or sign-outs.

## Source control

Stage only your own files. Never pass `--no-verify`. If a check fails, fix the failure.
