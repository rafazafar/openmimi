import { hasWebhook, catalog, cloudPath, manifests } from "../../shared/recorders/catalog";
import {
  credentialKeys,
  defaultPlaudSyncOptions,
  defaults,
  sameTools,
  toolFields,
  type Connection,
  type Options,
  type PlaudSyncOptions,
} from "../../shared/recorders/connections";
import type { EssentialTools } from "../../shared/recorders/providers/essential/adapter";
import { bounded, https } from "../../shared/recorders/http";
import { object } from "../../shared/recorders/normalize";
import { jensenFilters } from "../../shared/recorders/protocols/jensen";
import { pocketFirmware } from "../../shared/recorders/protocols/pocketLibre";
import { PROVIDERS, type Provider } from "../../shared/recorders/types";
import { folderLevel, reach } from "../access";
import { ownerOf, type User } from "../auth";
import { parse, RecorderError, stale } from "./body";

const invalid = () => new RecorderError(400, "invalid_connection", "Invalid recorder connection.");
const endpointError = () =>
  new RecorderError(
    400,
    "invalid_endpoint",
    "Use a public HTTPS service address without credentials, queries or fragments.",
  );
const pathError = () =>
  new RecorderError(400, "invalid_path", "Choose compatible recorder paths and supported firmware.");
function fields(input: unknown, allowed: readonly string[]) {
  let data;
  try {
    data = object(input);
  } catch {
    throw invalid();
  }
  if (Object.keys(data).some((k) => !allowed.includes(k))) throw invalid();
  return data;
}
export async function managementBody(req: Request, action = false) {
  try {
    const value = object(parse(await bounded(req.body, 65536)));
    if (action && Object.keys(value).length) throw invalid();
    return value;
  } catch (e) {
    if (e instanceof RangeError)
      throw new RecorderError(413, "payload_too_large", "Recorder payload too large.");
    throw invalid();
  }
}
export async function destination(db: D1Database, user: User, id: string | null | undefined, owned = true) {
  if (!id) return;
  const access = await reach(db, user);
  if (folderLevel(access, id) !== 2 || (owned && access.rows.get(id)?.ownerId !== ownerOf(user)))
    throw new RecorderError(403, "destination_forbidden", "Cannot import into this folder.");
}
function text(value: unknown, max: number) {
  if (
    typeof value !== "string" ||
    /[\x00-\x1f\x7f-\x9f]/.test(value) ||
    !value.trim() ||
    value.trim().length > max
  )
    throw invalid();
  return value.trim();
}
function host(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length > 253 ||
    !value.split(".").every((x) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))
  )
    return false;
  try {
    return new URL(https("https://" + value)).hostname === value;
  } catch {
    return false;
  }
}
export function endpoint(address: string, ...origins: (string | undefined)[]) {
  try {
    const url = new URL(https(address));
    if (
      address.includes("?") ||
      !host(url.hostname) ||
      origins.some((o) => o && url.origin === new URL(o).origin)
    )
      throw endpointError();
    return address;
  } catch {
    throw endpointError();
  }
}
function options(input: unknown, previous?: Options): Options {
  const data = fields(input, Object.keys(defaults)),
    result: Options = { ...(previous ?? defaults) };
  const lengths = { uid: 256, folderId: 80, organization: 256, model: 40, firmware: 40, endpoint: 2048 };
  for (const key of Object.keys(lengths) as (keyof typeof lengths)[]) {
    if (key in data) result[key] = data[key] === null ? null : text(data[key], lengths[key]);
  }
  for (const key of ["local", "unofficial", "experimental"] as const) {
    if (!(key in data)) continue;
    if (typeof data[key] !== "boolean") throw invalid();
    result[key] = data[key];
  }
  if ("audioHosts" in data) {
    const a = data.audioHosts;
    if (!Array.isArray(a) || a.length > 16 || new Set(a).size !== a.length || !a.every(host)) throw invalid();
    result.audioHosts = a;
  }
  if ("tools" in data) {
    result.tools = null;
    if (data.tools !== null) {
      const tools = fields(data.tools, toolFields);
      if (
        !tools.list ||
        !tools.detail ||
        Object.values(tools).some(
          (v) =>
            typeof v !== "string" ||
            !/^[\w.-]{1,100}$/.test(v) ||
            ["constructor", "__proto__", "prototype"].includes(v),
        )
      )
        throw invalid();
      result.tools = tools as EssentialTools;
    }
  }
  return result;
}
export function credentials(provider: Provider, input: unknown) {
  const key = credentialKeys[provider];
  if (!key) throw invalid();
  const value = fields(input, [key])[key];
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    !/^[!-~]{1,16384}$/.test(value) ||
    /^(?:Bearer$|\*{3,}|x{6,16}$|<.*>$)/i.test(value)
  )
    throw invalid();
  return { [key]: value };
}

function validateSyncOptions(input: unknown, previous?: PlaudSyncOptions): PlaudSyncOptions {
  const base = previous ?? defaultPlaudSyncOptions;
  const data = fields(input, ["initialLookbackDays", "preferOpenMimiTranscription"]);
  const initialLookbackDays =
    "initialLookbackDays" in data ? Number(data.initialLookbackDays) : base.initialLookbackDays;
  if (!Number.isSafeInteger(initialLookbackDays) || initialLookbackDays < 1 || initialLookbackDays > 365) {
    throw invalid();
  }
  const preferOpenMimiTranscription =
    "preferOpenMimiTranscription" in data
      ? data.preferOpenMimiTranscription
      : base.preferOpenMimiTranscription;
  if (typeof preferOpenMimiTranscription !== "boolean") throw invalid();
  return { initialLookbackDays, preferOpenMimiTranscription };
}

export function validate(input: unknown, origins: (string | undefined)[], old?: Connection) {
  const allowedKeys = [
    "label",
    "paths",
    "options",
    "credentials",
    ...(old?.authMode === "oauth" ? ["autoSync", "syncOptions"] : []),
    old ? "revision" : "provider",
  ];
  const b = fields(input, allowedKeys);
  if (old && !Object.keys(b).some((k) => k !== "revision")) throw invalid();
  if ("revision" in b) {
    if (!Number.isSafeInteger(b.revision) || Number(b.revision) < 1) throw invalid();
    if (b.revision !== old?.revision) throw stale();
  }
  const provider = old?.provider ?? PROVIDERS.find((p) => p === b.provider);
  if (!provider) throw invalid();
  const label = text("label" in b ? b.label : old?.label, 100);
  const selected = "paths" in b ? b.paths : old?.paths;
  if (!Array.isArray(selected) || !selected.length) throw pathError();
  const paths = catalog
    .filter((d) => d.provider === provider && d.state !== "stub" && selected.includes(d.id))
    .map((d) => d.id);
  if (paths.length !== selected.length) throw pathError();
  const o = options(b.options === undefined ? {} : b.options, old?.options);
  const isOAuth = old?.authMode === "oauth";
  if (isOAuth && b.credentials !== undefined) throw invalid();
  const autoSync =
    isOAuth && "autoSync" in b
      ? typeof b.autoSync === "boolean"
        ? b.autoSync
        : (() => {
            throw invalid();
          })()
      : old?.autoSync;
  const syncOptions =
    isOAuth && "syncOptions" in b
      ? validateSyncOptions(b.syncOptions, old?.syncOptions ?? undefined)
      : (old?.syncOptions ?? undefined);
  const secret = b.credentials == null ? b.credentials : credentials(provider, b.credentials);
  const saved = secret === undefined ? !!old?.hasCredentials : !!secret;
  const has = (path: string) => paths.includes(path);
  const path = cloudPath(provider, paths),
    manifest = manifests[provider];
  const dual = path?.runtime === "both";
  const required = !isOAuth && !!path && (!dual || !o.local);
  const mappingChanged = old && !sameTools(o.tools, old.options.tools);
  if ((required && !saved) || (mappingChanged && !secret))
    throw new RecorderError(400, "missing_credential", "Enter a recorder key or token.");
  if (
    (!dual && (o.local || (!isOAuth && !required && saved))) ||
    ((!path || !manifest.audioHosts) && o.audioHosts.length)
  )
    throw invalid();
  const push = hasWebhook(provider, paths);
  if (push !== !!o.uid || (o.organization && (!push || manifest.webhookMode !== "organization")))
    throw invalid();
  if (!!o.tools !== (!!path && !!manifest.toolMapping)) throw invalid();
  if (path && manifest.endpoint && saved) {
    if (!o.endpoint || (old && old.options.endpoint !== o.endpoint && !secret)) throw endpointError();
    endpoint(o.endpoint, ...origins);
  } else if (o.endpoint) throw invalid();
  const dock = has("hidock-jensen"),
    libre = has("pocket-libre");
  const selectedPaths = catalog.filter((d) => paths.includes(d.id));
  if (
    selectedPaths.some((d) => d.unofficial) !== o.unofficial ||
    selectedPaths.some((d) => d.experimental) !== o.experimental
  )
    throw new RecorderError(400, "opt_in_required", "Explicit opt-in is required for this device.");
  if (
    dock
      ? !jensenFilters({ ...o, model: o.model ?? "", firmware: o.firmware ?? "" }).length
      : libre
        ? o.model !== "PKT01" || !pocketFirmware(o.firmware ?? "")
        : o.model || o.firmware
  )
    throw pathError();
  return { label, provider, paths, options: o, secret, push, autoSync, syncOptions };
}
