import { catalog } from "../../shared/recorders/catalog";
import { type Provider, PROVIDERS, type RecorderDescriptor } from "../../shared/recorders/types";

export type Source = { id: string; provider: Provider; model?: string; firmware?: string; paths: string[]; audio: boolean; folderId?: string; cloud: boolean };
export type Catalog = { sources: Source[]; adapters: RecorderDescriptor[] };

const names: Record<Provider, string> = {
  plaud: "Plaud", omi: "Omi", pocket: "HeyPocket / Pocket", clip: "Seeed", essential: "Nothing", onemira: "OneMira", hidock: "HiDock",
};
const features = ["audio", "transcript", "summary", "live", "webhooks"] as const;

export function families(data?: Catalog | null) {
  return PROVIDERS.map((provider) => {
    const paths = catalog.filter((d) => d.provider === provider).map((d) => data?.adapters?.find((a) => a.id === d.id) ?? d);
    const models = [...new Set(paths.flatMap((d) => d.models))];
    const capabilities = features.filter((k) => paths.some((d) => d.state !== "stub" && d.capabilities[k]));
    const sources = (data?.sources ?? []).filter((s) => s.provider === provider);
    return { provider, name: names[provider], models, capabilities, paths, sources };
  }).sort((a, b) => Number(!!b.sources.length) - Number(!!a.sources.length));
}

export function showPromo(dismissed: boolean, data?: Catalog | null) {
  return !dismissed && Array.isArray(data?.sources) && data.sources.length === 0;
}
