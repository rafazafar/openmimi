import type { Capabilities, Provider, RecorderDescriptor } from "./types";

const models: Record<Provider, string[]> = {
  storage: ["ZOOM", "Sony", "QZT"], comu: ["Action Pro", "Comulytic Note Pro"],
  plaud: ["Note", "Note Pro", "NotePin", "NotePin S"], omi: ["Pendant", "Glass Dev Kit", "DevKit"],
  pocket: ["PKT01"], clip: ["reSpeaker Clip"], essential: ["Ear (note)"], onemira: ["C1"], hidock: ["H1E", "P1"],
};
function path(provider: Provider, id: string, name: string, runtime: RecorderDescriptor["runtime"], ...flags: (keyof Capabilities)[]): RecorderDescriptor {
  const experimental = provider === "hidock", unofficial = experimental || id === "pocket-libre", stub = runtime === "partner";
  const capabilities: Capabilities = { audio: false, transcript: false, summary: false, live: false, webhooks: false, directHardware: false };
  for (const k of flags) capabilities[k] = true;
  return { id, provider, name, models: models[provider], tier: experimental ? 3 : ["clip", "essential", "onemira"].includes(provider) ? 2 : 1,
    runtime, experimental, unofficial, official: !unofficial, standing: unofficial ? "unofficial" : "official", capabilities,
    state: stub ? "stub" : unofficial ? "disabled" : "available",
    reason: stub ? "Partner SDK and credentials required." : unofficial ? "Explicit opt-in and supported firmware required." : undefined };
}
export const catalog = [
  path("storage", "storage-files", "USB / SD", "local", "audio"),
  path("plaud", "plaud-mcp", "Plaud MCP", "both", "transcript", "summary"),
  path("plaud", "plaud-cli", "Plaud CLI / Developer API", "local", "audio"),
  path("plaud", "plaud-embedded", "Plaud Embedded SDK", "partner"),
  path("comu", "comu-rest", "Comu", "worker", "transcript", "summary"),
  path("omi", "omi-rest", "Omi Developer API", "worker", "transcript", "summary"),
  path("omi", "omi-push", "Omi webhooks", "worker", "transcript", "summary", "audio", "live", "webhooks"),
  path("omi", "omi-gatt", "Omi BLE", "local", "audio", "live", "directHardware"),
  path("pocket", "pocket-rest", "HeyPocket API", "worker", "transcript", "summary", "audio"),
  path("pocket", "pocket-push", "HeyPocket webhooks", "worker", "transcript", "summary", "webhooks"),
  path("pocket", "pocket-libre", "Pocket BLE / Wi-Fi", "local", "audio", "directHardware"),
  path("clip", "clip-usb", "Seeed reSpeaker Clip", "local", "audio", "directHardware"),
  path("essential", "essential-mcp", "Nothing Essential MCP", "worker", "transcript", "summary"),
  path("onemira", "onemira-okf", "OneMira OKF", "local", "audio", "transcript", "summary"),
  path("onemira", "onemira-mcp", "OneMira MCP", "both", "transcript", "summary"),
  path("hidock", "hidock-jensen", "HiDock Jensen", "local", "audio", "directHardware"),
];
export function descriptor(id: string) {
  const d = catalog.find((x) => x.id === id);
  if (!d) throw new Error("Unknown recorder.");
  return d;
}
