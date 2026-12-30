import { catalog, manifests } from "../../shared/recorders/catalog";
import type { Catalog, Summary as Source } from "../../shared/recorders/connections";
import { type Provider, PROVIDERS } from "../../shared/recorders/types";

export type { Catalog, Source };

export const names = Object.fromEntries(PROVIDERS.map((id) => [id, manifests[id].name])) as Record<
  Provider,
  string
>;
const features = ["audio", "transcript", "summary", "live", "webhooks"] as const;

export function families(data?: Catalog | null) {
  // Keep featured devices together in catalog order, even after the first import.
  const rank = (family: { provider: Provider; sources: Source[] }) =>
    manifests[family.provider].featured ? 1 : family.sources.length ? 0 : 2;
  return PROVIDERS.map((provider) => {
    const paths = catalog
      .filter((d) => d.provider === provider)
      .map((d) => data?.adapters?.find((a) => a.id === d.id) ?? d);
    const models = [...new Set(paths.flatMap((d) => d.models))];
    const capabilities = features.filter((k) => paths.some((d) => d.state !== "stub" && d.capabilities[k]));
    const sources = (data?.sources ?? []).filter((s) => s.provider === provider);
    return { provider, name: names[provider], models, capabilities, paths, sources };
  }).sort((a, b) => rank(a) - rank(b));
}

export function showPromo(dismissed: boolean, data?: Catalog | null) {
  return !dismissed && !data?.envError && Array.isArray(data?.sources) && data.sources.length === 0;
}
