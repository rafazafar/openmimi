import type { AISettings, AIChange, Route, Feature } from "../../shared/aiSettings";
import { call, read } from "./transport";
const path = "/ai-settings";
export const aiSettingsApi = {
  get: () => read<AISettings>(path),
  async change(change: Exclude<AIChange, { op: "test" }>, rev: number): Promise<AISettings> {
    return (await call(path, "POST", { ...change, rev })).json();
  },
  async test(feature: Feature, route: Route, rev: number): Promise<{ ms: number }> {
    return (await call(path, "POST", { op: "test", feature, route, rev }, AbortSignal.timeout(95000))).json();
  },
};
