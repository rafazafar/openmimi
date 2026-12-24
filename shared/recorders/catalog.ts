import type { Capabilities, Provider, RecorderDescriptor } from "./types";
import { manifests, PROVIDERS } from "./providers/registry";
export { manifests };
function describe(provider: Provider): RecorderDescriptor[] {
  const { models, tier, paths } = manifests[provider];
  return paths.map(({ id, name, runtime, flags, experimental = false, unofficial = experimental }) => {
    const stub = runtime === "partner";
    const capabilities: Capabilities = {
      audio: false,
      transcript: false,
      summary: false,
      live: false,
      webhooks: false,
      directHardware: false,
    };
    for (const k of flags) capabilities[k] = true;
    return {
      id,
      provider,
      name,
      models,
      tier,
      runtime,
      experimental,
      unofficial,
      official: !unofficial,
      standing: unofficial ? "unofficial" : "official",
      capabilities,
      state: stub ? "stub" : unofficial ? "disabled" : "available",
      reason: stub
        ? "Partner SDK and credentials required."
        : unofficial
          ? "Explicit opt-in and supported firmware required."
          : undefined,
    };
  });
}
export const catalog = PROVIDERS.flatMap(describe);
export function cloudPath(provider: Provider, paths: string[]) {
  return manifests[provider].paths.find(
    (p) =>
      paths.includes(p.id) &&
      (p.runtime === "both" || p.runtime === "worker") &&
      !p.flags.includes("webhooks"),
  );
}
export function descriptor(id: string) {
  const d = catalog.find((x) => x.id === id);
  if (!d) throw new Error("Unknown recorder.");
  return d;
}

export function hasWebhook(provider: Provider, paths: readonly string[]) {
  return manifests[provider].paths.some((path) => paths.includes(path.id) && path.flags.includes("webhooks"));
}
