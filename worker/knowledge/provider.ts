import { structured, modelName } from "../ai";
import type { Meter } from "./chat";
import type { Request } from "./engine";
export const model = (env: Env) => env.SUMMARY_MODEL || modelName(env);
export function generator(env: Env, meter: Meter) {
  return (ask: Request) => structured(env, { kind: "knowledge", user: null, meter }, ask);
}
