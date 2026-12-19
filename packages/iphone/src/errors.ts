import { Schema } from "effect"

export class DaemonUnavailable extends Schema.TaggedError<DaemonUnavailable>()("DaemonUnavailable", {
  transport: Schema.Literals(["local", "ssh"]),
  message: Schema.String,
  fix: Schema.String,
}) {}

export class PhoneNotConnected extends Schema.TaggedError<PhoneNotConnected>()("PhoneNotConnected", {
  message: Schema.String,
  fix: Schema.String,
}) {}

export class AlertBlocking extends Schema.TaggedError<AlertBlocking>()("AlertBlocking", {
  alert: Schema.String,
  message: Schema.String,
  fix: Schema.String,
}) {}

export class ElementNotFound extends Schema.TaggedError<ElementNotFound>()("ElementNotFound", {
  message: Schema.String,
  fix: Schema.String,
}) {}

export class WaitTimedOut extends Schema.TaggedError<WaitTimedOut>()("WaitTimedOut", {
  message: Schema.String,
}) {}

export class WrongDevice extends Schema.TaggedError<WrongDevice>()("WrongDevice", {
  message: Schema.String,
  fix: Schema.String,
}) {}

export class PhoneActionFailed extends Schema.TaggedError<PhoneActionFailed>()("PhoneActionFailed", {
  tool: Schema.String,
  message: Schema.String,
}) {}

export class PolicyRefused extends Schema.TaggedError<PolicyRefused>()("PolicyRefused", {
  capability: Schema.String,
  target: Schema.String,
  reason: Schema.String,
  fix: Schema.String,
}) {}

export const PhoneFailure = Schema.Union([
  DaemonUnavailable,
  PhoneNotConnected,
  AlertBlocking,
  ElementNotFound,
  WaitTimedOut,
  WrongDevice,
  PhoneActionFailed,
  PolicyRefused,
])
export type PhoneFailure = typeof PhoneFailure.Type
