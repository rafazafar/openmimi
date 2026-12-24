import { cloudPath, manifests } from "../../shared/recorders/catalog";
import { mcp, mcpHttp } from "../../shared/recorders/mcp";
import { check } from "../../shared/recorders/normalize";
import { comu } from "../../shared/recorders/providers/comu/adapter";
import { essential, essentialTools } from "../../shared/recorders/providers/essential/adapter";
import { omi } from "../../shared/recorders/providers/omi/adapter";
import { oneMira, onemiraTools } from "../../shared/recorders/providers/onemira/adapter";
import { plaud, PLAUD_MCP, plaudTools } from "../../shared/recorders/providers/plaud/adapter";
import { pocket } from "../../shared/recorders/providers/pocket/adapter";
import type { Provider, RecorderAdapter } from "../../shared/recorders/types";
import { bad } from "../http";
import type { Source } from "./config";

type Registration = {
  create: (key: string, source: Source) => RecorderAdapter;
  tools?: (source: Source) => string[];
  optionalTool?: string;
  fixedEndpoint?: string;
};

const registry: Partial<Record<Provider, Registration>> = {
  comu: { create: (key) => comu(key) },
  omi: { create: (key) => omi(key) },
  pocket: { create: (key) => pocket(key) },
  plaud: {
    create: (key) => plaud(mcpHttp(PLAUD_MCP, key)),
    fixedEndpoint: PLAUD_MCP,
    tools: () => plaudTools,
  },
  essential: {
    create: (key, s) => essential(mcpHttp(s.endpoint!, key), s.tools!),
    tools: (s) => essentialTools(s.tools!),
  },
  onemira: {
    create: (key, s) => oneMira(mcpHttp(s.endpoint!, key)),
    tools: () => onemiraTools,
    optionalTool: "mira_session_read",
  },
};

function resolve(source: Source) {
  const manifest = manifests[source.provider],
    provider = registry[source.provider];
  const key = manifest.credential && source.secrets[manifest.credential];
  if (
    !provider ||
    !key ||
    !cloudPath(source.provider, source.paths) ||
    (manifest.endpoint && !source.endpoint) ||
    (manifest.toolMapping && !source.tools)
  )
    throw bad("Cloud reads unavailable.", 503);
  return { provider, key, manifest };
}
export function cloud(source: Source) {
  const { provider, key } = resolve(source);
  return provider.create(key, source);
}
export async function probe(source: Source, request: AbortSignal) {
  const { provider, key, manifest } = resolve(source);
  const signal = AbortSignal.any([request, AbortSignal.timeout(10000)]);
  if (!provider.tools) {
    const adapter = provider.create(key, source);
    try {
      const page = await adapter.list!({ limit: 1, kind: manifest.defaultKind }, signal);
      check(page.items.length <= 1);
    } finally {
      await adapter.close?.();
    }
    return;
  }
  const tools = provider.tools(source);
  const port = mcpHttp(provider.fixedEndpoint ?? source.endpoint!, key, (url, init) =>
    fetch(url, { ...init, signal }),
  );
  const client = mcp(port, tools, { requireReadOnly: !!manifest.toolMapping });
  try {
    for (const name of tools) if (name !== provider.optionalTool) check(await client.has(name, signal));
  } finally {
    await client.close();
  }
}
