export const languageFeatures = ["minutes", "ask", "insights", "translate", "knowledge"] as const;
export type LanguageFeature = (typeof languageFeatures)[number];
export const features = [...languageFeatures, "speech", "live"] as const;
export type Feature = (typeof features)[number];
export type Protocol = "responses" | "chat" | "elevenlabs" | "workers";
export type Connection = {
  id: string;
  name: string;
  protocol: Protocol;
  url: string;
  managed: boolean; // true for connections created in Settings. Server connections are read-only.
};
export type Route = { connection: string; model: string; effort?: string };
export type Routes = Partial<Record<Feature | "default", Route>>;
export type AISettings = {
  rev: number;
  encryptedStorage: boolean;
  connections: Connection[];
  routes: Routes;
  // The server defaults used when no settings override is present.
  defaults: Partial<Record<Feature, Route>>;
};
export type AIChange =
  | {
      op: "connection";
      id?: string;
      name: string;
      protocol: Exclude<Protocol, "workers">;
      url: string;
      key?: string;
    }
  | { op: "remove"; id: string }
  | { op: "routes"; routes: Routes }
  | { op: "test"; feature: Feature; route: Route };
export function effectiveRoute(settings: Pick<AISettings, "routes" | "defaults">, feature: Feature) {
  const { routes, defaults } = settings;
  if (routes[feature]) return routes[feature];
  if (feature === "live") {
    const speech = routes.speech;
    if (!speech) return defaults.live;
    return speech.connection === "workers"
      ? undefined
      : { connection: speech.connection, model: "scribe_v3_live" };
  }
  if (feature === "speech") return defaults.speech;
  return routes.default ?? defaults[feature];
}

export const NOVA = "@cf/deepgram/nova-3";
export const isLanguage = (feature: Feature | "default") => feature !== "speech" && feature !== "live";
export const modelPattern = /^[\w@][\w./:@+-]*$/;
export const effortPattern = /^[\w-]{1,32}$/;

export function compatible(connection: Connection, feature: Feature | "default") {
  return isLanguage(feature)
    ? connection.protocol !== "elevenlabs"
    : connection.protocol === "elevenlabs" || (feature === "speech" && connection.protocol === "workers");
}

export function cleanUrl(input: string) {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password || /[?#\\\s]/.test(input.trim())) return "";
    const host = url.hostname.replace(/\.$/, "");
    if (!host.includes(".") || /^[\d.]+$|:|\.(local|localhost|internal|lan|home|arpa)$/i.test(host))
      return "";
    return url.href.replace(/\/+$/, "");
  } catch {
    return "";
  }
}
