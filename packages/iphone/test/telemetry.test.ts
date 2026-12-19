import { describe, expect, it } from "@effect/vitest"
import { Effect, Exit, Layer, Predicate, Ref, Tracer } from "effect"
import { fakeLayer, fakeUdid } from "../src/fake.ts"
import { openUrl, PhoneSettings, Receipts, typeText, type Receipt } from "../src/index.ts"

describe("phone telemetry", () => {
  it.effect("spans name the capability, never carry typed text or phone numbers, and fail on refusal", () =>
    Effect.gen(function* () {
      const spans: Tracer.NativeSpan[] = []
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        },
      })
      const receipts = yield* Ref.make<readonly Receipt[]>([])
      const layer = Layer.mergeAll(
        fakeLayer(),
        Receipts.memory(receipts),
        Layer.succeed(PhoneSettings, PhoneSettings.of({ allow: {}, device: fakeUdid })),
      )
      const typed = "zqmeet at noonqz"
      yield* typeText.handler({ text: typed }).pipe(Effect.provide(layer), Effect.withTracer(tracer))
      yield* openUrl
        .handler({ url: "tel:+15555550142" })
        .pipe(Effect.provide(layer), Effect.withTracer(tracer), Effect.exit)

      expect(spans.map(({ name }) => name)).toEqual([
        "Iphone.type_text",
        "Iphone.checkDevice",
        "Iphone.call",
        "Iphone.call",
        "Iphone.open_url",
      ])
      const attributes = JSON.stringify(spans.map(({ attributes }) => [...attributes]))
      expect(attributes).not.toContain(typed)
      expect(attributes).not.toContain("5555550142")
      const refused = spans.find(({ name }) => name === "Iphone.open_url")
      expect(refused?.attributes.get("ratphone.verdict")).toBe("gate")
      expect(Predicate.isTagged(refused?.status, "Ended") && Exit.isFailure(refused.status.exit)).toBe(true)
    }),
  )
})
