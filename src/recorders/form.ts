import { hasWebhook, cloudPath, manifests } from "../../shared/recorders/catalog";
import {
  credentialKeys,
  defaults,
  sameTools,
  type Connection,
  type Create,
  type Edit,
  type Options,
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
  const auth = !!path;
  const hosted = auth && (!!d.token || (d.saved && !d.clear));
  return {
    dual,
    essential,
    auth,
    hosted,
    endpoint: essential || (!!path && !!manifest.endpoint && (hosted || !d.options.local)),
    push: hasWebhook(d.provider, d.paths),
    pocket: !!path && !!manifest.audioHosts,
    libre: has("pocket-libre"),
    dock: has("hidock-jensen"),
  };
}
export function complete(d: Draft) {
  const v = visible(d),
    o = d.options;
  if (
    (v.auth && d.token && !d.token.trim()) ||
    !d.label.trim() ||
    !d.paths.length ||
    (v.push && !o.uid?.trim())
  )
    return false;
  if (v.auth && !v.hosted && !(v.dual && o.local)) return false;
  if (v.endpoint && (!o.endpoint || (!d.token && o.endpoint !== d.originalEndpoint))) return false;
  if (
    v.essential &&
    (!o.tools?.list.trim() || !o.tools.detail.trim() || (!d.token && !sameTools(d.originalTools, o.tools)))
  )
    return false;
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
    local: v.dual && o.local,
    uid: v.push ? o.uid : null,
    organization: v.push && manifests[d.provider].webhookMode === "organization" ? o.organization : null,
    audioHosts: v.pocket ? d.hosts.split(/[,\s]+/).filter(Boolean) : [],
    tools: v.essential ? o.tools : null,
    endpoint: v.endpoint ? o.endpoint : null,
    model: v.libre ? "PKT01" : v.dock ? o.model : null,
    firmware: v.libre || v.dock ? o.firmware : null,
    unofficial: (v.libre || v.dock) && o.unofficial,
    experimental: v.dock && o.experimental,
  };
  const data: Create = { provider: d.provider, label: d.label.trim(), paths: d.paths, options };
  if (v.auth && d.token) data.credentials = { [credentialKeys[d.provider]!]: d.token };
  else if (d.saved && (d.clear || !v.auth)) data.credentials = null;
  return data;
}
export function patch(d: Draft, revision: number): Edit {
  const { provider: _, ...body } = payload(d);
  return { ...body, revision };
}
