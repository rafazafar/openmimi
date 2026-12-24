import { catalog } from "../../shared/recorders/catalog";
import type { Catalog, Summary as Source } from "../../shared/recorders/connections";
import { type Provider, PROVIDERS } from "../../shared/recorders/types";

export type { Catalog, Source };

export const names: Record<Provider, string> = {
  plaud: "Plaud", omi: "Omi", pocket: "HeyPocket / Pocket", clip: "Seeed", essential: "Nothing", onemira: "OneMira", hidock: "HiDock",
};
const features = ["audio", "transcript", "summary", "live", "webhooks"] as const;

export function families(data?: Catalog | null) {
  return PROVIDERS.map((provider) => {
    const paths = catalog.filter((d) => d.provider === provider).map((d) => data?.adapters?.find((a) => a.id === d.id) ?? d);
    const models = [...new Set(paths.flatMap((d) => d.models))];
    const capabilities = features.filter((k) => paths.some((d) => d.state !== "stub" && d.capabilities[k]));
    const sources = (data?.sources ?? []).filter((s) => s.provider === provider);
    return { provider, name: names[provider], models, capabilities, paths, sources, connected: sources.some((s) => s.paths.length > 0) };
  }).sort((a, b) => Number(!!b.sources.length) - Number(!!a.sources.length)
    || Number(a.paths.every((p) => p.unofficial)) - Number(b.paths.every((p) => p.unofficial)));
}

export function showPromo(dismissed: boolean, data?: Catalog | null) {
  return !dismissed && !data?.envError && Array.isArray(data?.sources) && data.sources.length === 0;
}
