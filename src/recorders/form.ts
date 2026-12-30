import { hasWebhook, cloudPath, manifests } from "../../shared/recorders/catalog";
import {
  credentialKeys,
  defaultPlaudSyncOptions,
  defaults,
  sameTools,
  type AuthMode,
  type Connection,
  type Create,
  type Edit,
  type Options,
  type PlaudSyncOptions,
} from "../../shared/recorders/connections";
import { jensenFilters } from "../../shared/recorders/protocols/jensen";
import { pocketFirmware } from "../../shared/recorders/protocols/pocketLibre";
import type { Provider } from "../../shared/recorders/types";
import { names } from "./families";

export function initial(provider: Provider, old?: Connection) {
  return {
    label: old?.label ?? names[provider],
    provider,
    paths: old?.paths ?? [manifests[provider].paths[0]!.id],
    options: old?.options ?? { ...defaults },
    hosts: old?.options.audioHosts.join(", ") ?? "",
    token: "",
    clear: false,
    saved: !!old?.hasCredentials,
    authMode: (old?.authMode ?? "manual") as AuthMode,
    autoSync: old?.autoSync ?? true,
    syncOptions: { ...(old?.syncOptions ?? defaultPlaudSyncOptions) } as PlaudSyncOptions,
    originalEndpoint: old?.options.endpoint,
    originalTools: old?.options.tools,
  };
}
export type Draft = ReturnType<typeof initial>;
export function visible(d: Draft) {
  const has = (path: string) => d.paths.includes(path);
  const path = cloudPath(d.provider, d.paths),
    manifest = manifests[d.provider];
  const dual = path?.runtime === "both",
    essential = !!path && !!manifest.toolMapping;
  const oauth = !!path && !!manifest.oauth;
  const auth = !!path && d.authMode !== "oauth";
  const hosted = auth && (!!d.token || (d.saved && !d.clear));
  return {
    dual,
    essential,
    oauth,
    auth,
    hosted,
    endpoint: essential || (!!path && !!manifest.endpoint && (hosted || !d.options.local)),
    push: hasWebhook(d.provider, d.paths),
    pocket: !!path && !!manifest.audioHosts,
    libre: has("pocket-libre"),
    dock: has("hidock-jensen"),
    doway: has("doway-gatt"),
  };
}
export function complete(d: Draft) {
  const v = visible(d),
    o = d.options;
  if (!d.label.trim() || !d.paths.length || (v.push && !o.uid?.trim())) return false;
  if (d.authMode === "oauth") return true;
  if (v.auth && d.token && !d.token.trim()) return false;
  if (v.auth && !v.hosted && !(v.dual && o.local)) return false;
  if (v.endpoint && (!o.endpoint || (!d.token && o.endpoint !== d.originalEndpoint))) return false;
  if (
    v.essential &&
    (!o.tools?.list.trim() || !o.tools.detail.trim() || (!d.token && !sameTools(d.originalTools, o.tools)))
  )
    return false;
  if (v.doway && !(o.unofficial && o.experimental)) return false;
  if (v.dock && !jensenFilters({ ...o, model: o.model ?? "", firmware: o.firmware ?? "" }).length)
    return false;
  if (v.libre && !(o.unofficial && pocketFirmware(o.firmware ?? ""))) return false;
  return true;
}
export function payload(d: Draft): Create {
  const v = visible(d),
    o = d.options;
  const options: Options = {
    ...defaults,
    folderId: o.folderId,
    local: v.dual && d.authMode !== "oauth" && o.local,
    uid: v.push ? o.uid : null,
    organization: v.push && manifests[d.provider].webhookMode === "organization" ? o.organization : null,
    audioHosts: v.pocket ? d.hosts.split(/[,\s]+/).filter(Boolean) : [],
    tools: v.essential ? o.tools : null,
    endpoint: v.endpoint ? o.endpoint : null,
    model: v.libre ? "PKT01" : v.dock ? o.model : null,
    firmware: v.libre || v.dock ? o.firmware : null,
    unofficial: (v.libre || v.dock || v.doway) && o.unofficial,
    experimental: (v.dock || v.doway) && o.experimental,
  };
  const data: Create = { provider: d.provider, label: d.label.trim(), paths: d.paths, options };
  if (d.authMode === "oauth") {
    data.autoSync = d.autoSync;
    data.syncOptions = d.syncOptions;
  } else if (v.auth && d.token) {
    data.credentials = { [credentialKeys[d.provider]!]: d.token };
  } else if (d.saved && (d.clear || !v.auth)) {
    data.credentials = null;
  }
  return data;
}
export function patch(d: Draft, revision: number): Edit {
  const { provider: _, ...body } = payload(d);
  return { ...body, revision };
}
