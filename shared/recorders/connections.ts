import { catalog, manifests, cloudPath } from "./catalog";
import type { EssentialTools } from "./providers/essential/adapter";
import type { PlaudFileSummary } from "./providers/plaud/client";
import type { Provider, RecorderDescriptor } from "./types";

export const credentialKeys: Partial<Record<Provider, string>> = Object.fromEntries(
  Object.entries(manifests).flatMap(([provider, manifest]) =>
    manifest.credential ? [[provider, manifest.credential]] : [],
  ),
);
export const toolFields = [
  "list",
  "detail",
  "transcript",
  "summary",
  "tasks",
  "idArg",
  "cursorArg",
  "itemsField",
  "idField",
  "transcriptField",
  "summaryField",
] as const;
export const sameTools = (a?: EssentialTools | null, b?: EssentialTools | null) =>
  toolFields.every((k) => a?.[k] === b?.[k]);
export function webhookAddress(url: string, uid?: string | null) {
  return uid ? url + "?uid=" + encodeURIComponent(uid) : url;
}
export type Options = {
  uid: string | null;
  folderId: string | null;
  organization: string | null;
  model: string | null;
  firmware: string | null;
  endpoint: string | null;
  tools: EssentialTools | null;
  audioHosts: string[];
  local: boolean;
  unofficial: boolean;
  experimental: boolean;
};
export const defaults: Options = {
  uid: null,
  folderId: null,
  organization: null,
  audioHosts: [],
  model: null,
  firmware: null,
  endpoint: null,
  tools: null,
  local: false,
  unofficial: false,
  experimental: false,
};
export type AuthMode = "manual" | "oauth";
export type RecordedMeeting = {
  id: string;
  folderId: string | null;
  inTrash?: true;
};
export type DowayImportEntry = RecordedMeeting & {
  filename: string;
  size: number;
};
export type PlaudPage = { page: number; cursor?: string };
export type PlaudRecordings = {
  items: (PlaudFileSummary & { meeting?: RecordedMeeting })[];
  next?: PlaudPage;
};
export type PlaudSelection = { fileId: string; folderId: string | null };
export type PlaudSyncOptions = {
  preferOpenMimiTranscription: boolean;
  initialLookbackDays: number;
};
export type SyncSummary = {
  imported: number;
  existing: number;
  skipped: number;
  failed: number;
  at: number;
};
export const defaultPlaudSyncOptions: PlaudSyncOptions = {
  preferOpenMimiTranscription: false,
  initialLookbackDays: 30,
};
export type Create = {
  provider: Provider;
  label: string;
  paths: string[];
  options?: Partial<Options>;
  credentials?: Record<string, string | null> | null;
  autoSync?: boolean;
  syncOptions?: Partial<PlaudSyncOptions>;
};
export type Edit = Partial<Omit<Create, "provider">> & { revision?: number };
export type Failure =
  | "reconnect"
  | "unsupported"
  | "unavailable"
  | "destination"
  | "encryption"
  | "invalid_grant"
  | "rate_limited";
type Base = {
  id: string;
  label: string;
  provider: Provider;
  paths: string[];
  model?: string;
  firmware?: string;
  audio: boolean;
  folderId?: string;
  cloud: boolean;
  lastSyncAt: number | null;
  lastError: Failure | null;
};
export type ConnectionStatus = "untested" | "ready" | "active" | "syncing" | "needs_reconnect" | "error";
export type Connection = Base & {
  managedBy: "user";
  status: ConnectionStatus;
  options: Options;
  authMode?: AuthMode;
  accountId?: string | null;
  accountLabel?: string | null;
  autoSync?: boolean;
  syncOptions?: PlaudSyncOptions | null;
  lastSyncSummary?: SyncSummary | null;
  lastErrorDetail?: string | null;
  revision: number;
  createdAt: number;
  updatedAt: number;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  webhookUrl: string | null;
  rotatedAt: number | null;
  bridgeEligible: boolean;
  hasBridgeToken: boolean;
  bridgeTokenCreatedAt: number | null;
};
export type Summary = Connection | (Base & { managedBy: "env"; status: "managed" });
export type Catalog = {
  sources: Summary[];
  adapters: RecorderDescriptor[];
  envError?: true;
  checkpoints?: { source: string; updatedAt: number; more: number }[];
};
export type Saved = { connection: Connection; webhookUrl?: string; webhookSecret?: string };
export type Rotation = {
  webhookUrl: string;
  webhookSecret: string;
  rotatedAt: number;
  previousValidUntil: number;
};
export type Issued = { bridgeToken: string; bridgeTokenCreatedAt: number };
export const isConnection = (id: string) => /^rc_[a-f0-9]{64}$/.test(id);
export function localPaths(paths: string[], local: boolean, bridge = false) {
  return catalog.filter(
    (p) =>
      paths.includes(p.id) &&
      (p.runtime === "local" || (local && p.runtime === "both")) &&
      (!bridge || manifests[p.provider].paths.some((path) => path.id === p.id && path.bridge)),
  );
}
export function capabilities(paths: string[], hasCredential: boolean, hosts: string[], local: boolean) {
  const enabled = catalog.find((p) => paths.includes(p.id) && cloudPath(p.provider, [p.id]));
  return {
    cloud: hasCredential && !!enabled,
    audio: !!enabled && !!manifests[enabled.provider].audioHosts && hosts.length > 0,
    bridgeEligible: localPaths(paths, local, true).length > 0,
  };
}
