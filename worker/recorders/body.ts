import { HTTPException } from "hono/http-exception";
import { bounded, decode, UpstreamError } from "../../shared/recorders/http";
import { InvalidRecording, object } from "../../shared/recorders/normalize";
import { bad } from "../http";

export function parse(data: Uint8Array): unknown {
  try { return JSON.parse(decode(data)); } catch { throw bad("Invalid JSON."); }
}
export const body = async (req: Request) => object(parse(await bounded(req.body)));
export function recorderError(e: Error): never {
  if (e instanceof HTTPException) throw e;
  if (e instanceof InvalidRecording) throw bad(e.message);
  if (e instanceof RangeError) throw bad("Recorder payload too large.", 413);
  if (e instanceof UpstreamError) throw bad(e.message, 502);
  throw bad("Recorder unavailable.", 503);
}
