import { HTTPException } from "hono/http-exception";
import type { Failure } from "../../shared/recorders/connections";
import { bounded, decode, UpstreamError } from "../../shared/recorders/http";
import { InvalidRecording, object } from "../../shared/recorders/normalize";
import { bad } from "../http";

export function parse(data: Uint8Array): unknown {
  try {
    return JSON.parse(decode(data));
  } catch {
    throw bad("Invalid JSON.");
  }
}
export const body = async (req: Request) => object(parse(await bounded(req.body)));
export function recorderError(e: Error): never {
  if (e instanceof HTTPException) throw e;
  if (e instanceof InvalidRecording) throw bad(e.message);
  if (e instanceof RangeError)
    throw new RecorderError(413, "payload_too_large", "Recorder payload too large.");
  if (e instanceof UpstreamError) throw bad(e.message, 502);
  throw bad("Recorder unavailable.", 503);
}

export class RecorderError extends HTTPException {
  constructor(
    status: Parameters<typeof bad>[1],
    readonly code: string,
    message: string,
  ) {
    super(status, { message });
  }
}
export const invalidHook = () => new RecorderError(401, "invalid_webhook", "Invalid webhook proof.");
export const invalidBridge = () => new RecorderError(401, "invalid_bridge_token", "Invalid bridge token.");
export const limited = () => new RecorderError(429, "rate_limited", "Too many requests. Try again later.");
export const stale = () =>
  new RecorderError(409, "stale_connection", "Connection changed. Reload and try again.");
export const changed = () =>
  new RecorderError(409, "configuration_changed", "Recorder configuration changed.");
export const missing = () => new RecorderError(404, "connection_not_found", "Recorder connection not found.");

export function classify(e: unknown): Failure | "configuration_changed" {
  if (e instanceof RecorderError) {
    if (["encryption_unavailable", "decryption_failed"].includes(e.code)) return "encryption";
    if (e.code === "destination_forbidden") return "destination";
    if (e.code === "invalid_grant") return "invalid_grant";
    if (e.code === "rate_limited") return "rate_limited";
    if (["configuration_changed", "connection_not_found", "stale_connection"].includes(e.code))
      return "configuration_changed";
  }
  if (e instanceof UpstreamError) {
    if (e.status === 401 || e.status === 403) return "reconnect";
    if (e.status < 500 && e.status !== 429 && e.status !== 408) return "unsupported";
  }
  if (e instanceof InvalidRecording || e instanceof SyntaxError || e instanceof RangeError)
    return "unsupported";
  return "unavailable";
}
