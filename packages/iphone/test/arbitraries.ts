import { Schema } from "effect"
import * as Arbitrary from "effect/Arbitrary"

export const pick = <const A extends readonly [string, ...string[]]>(values: A) =>
  Arbitrary.schema(Schema.Literals(values))

const letters = Schema.Literals(["a", "e", "k", "o", "s", "t", "u", "x", "z"])
const digits = Schema.Literals(["0", "1", "2", "5", "7", "9"])

export const word = Arbitrary.array(Arbitrary.schema(letters), { minLength: 3, maxLength: 10 }).pipe(
  Arbitrary.map((chars) => chars.join("")),
)

export const number = Arbitrary.array(Arbitrary.schema(digits), { minLength: 7, maxLength: 12 }).pipe(
  Arbitrary.map((chars) => `+1${chars.join("")}`),
)

export const casing = Arbitrary.schema(Schema.Literals(["lower", "upper", "as-is"])).pipe(
  Arbitrary.map(
    (mode) => (value: string) =>
      mode === "lower" ? value.toLowerCase() : mode === "upper" ? value.toUpperCase() : value,
  ),
)

export const secretText = Arbitrary.all({ marker: word, tail: Arbitrary.array(word, { maxLength: 3 }) }).pipe(
  Arbitrary.map(({ marker, tail }) => `zq${marker}qz ${tail.join(" ")}`.trim()),
)
