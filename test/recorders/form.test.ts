import { expect, test, vi } from "vitest";
import {
  capabilities,
  defaults,
  webhookAddress,
  type Catalog,
  type Connection,
} from "../../shared/recorders/connections";
import type { Session } from "../../shared/accounts";
import { catalogResult, loadCatalog } from "../../src/recorders/catalog";
import { families, showPromo } from "../../src/recorders/families";
import { complete, initial, patch, payload } from "../../src/recorders/form";

const saved: Connection = {
  managedBy: "user",
  label: "My device",
  provider: "onemira",
  id: "rc_" + "a".repeat(64),
  paths: ["onemira-mcp"],
  options: { ...defaults, endpoint: "https://mcp.test" },
  hasCredentials: true,
  hasWebhookSecret: false,
  webhookUrl: null,
  bridgeEligible: false,
  hasBridgeToken: false,
  bridgeTokenCreatedAt: null,
  revision: 5,
  status: "ready",
  lastSyncAt: 1,
  rotatedAt: null,
  createdAt: 1,
  updatedAt: 1,
  audio: false,
  cloud: true,
  lastError: null,
};
test("edit preserves untouched credentials, changing endpoint forces replacement and clearing removes abandoned settings", () => {
  const d = initial("onemira", saved);
  expect(complete(d)).toBe(true);
  expect(patch(d, 5)).not.toHaveProperty("credentials");
  expect(patch(d, 5)).not.toHaveProperty("provider");
  expect(patch(d, 5)).toMatchObject({ revision: 5 });
  d.options = { ...d.options, endpoint: "https://another.test" };
  expect(complete(d)).toBe(false);
  d.token = "new-key";
  expect(complete(d)).toBe(true);
  expect(payload(d).credentials).toEqual({ ONEMIRA_MCP_TOKEN: "new-key" });
  d.token = "";
  d.clear = true;
  expect(complete(d)).toBe(false);
  d.options.local = true;
  expect(complete(d)).toBe(true);
  expect(patch(d, 5)).toMatchObject({ credentials: null, options: { endpoint: null, local: true } });
  d.paths = ["onemira-okf"];
  expect(payload(d)).toMatchObject({ options: { local: false, endpoint: null } });
});
test("form gates firmware, explicit opt-ins, hosted credentials and push binding independently", () => {
  const d = initial("pocket");
  expect(complete(d)).toBe(false);
  d.token = "k";
  d.hosts = "a.test, b.test";
  expect(payload(d)).toMatchObject({
    credentials: { POCKET_API_KEY: "k" },
    options: { audioHosts: ["a.test", "b.test"] },
  });
  d.paths.push("pocket-push");
  expect(complete(d)).toBe(false);
  d.options.uid = "me";
  expect(complete(d)).toBe(true);
  d.paths = ["pocket-libre"];
  d.options.firmware = "1.7.1";
  expect(complete(d)).toBe(false);
  d.options.unofficial = true;
  expect(complete(d)).toBe(true);
  expect(payload(d)).not.toHaveProperty("credentials");
  expect(payload(d).options).toMatchObject({ audioHosts: [], uid: null, model: "PKT01" });
  const dock = initial("hidock");
  dock.options = { ...dock.options, model: "P1", firmware: "1.4.2", experimental: true };
  expect(complete(dock)).toBe(false);
  dock.options.unofficial = true;
  expect(complete(dock)).toBe(true);
  dock.options.firmware = "2.0";
  expect(complete(dock)).toBe(false);
  for (const [provider, path] of [
    ["clip", "clip-usb"],
    ["onemira", "onemira-okf"],
    ["plaud", "plaud-cli"],
    ["omi", "omi-gatt"],
  ] as const) {
    expect(complete({ ...initial(provider), paths: [path] })).toBe(true);
  }
  expect(capabilities(["omi-gatt"], false, [], false).bridgeEligible).toBe(false);
  expect(capabilities(["plaud-mcp"], true, [], true)).toMatchObject({ bridgeEligible: true, cloud: true });
  expect(capabilities(["plaud-mcp"], true, [], false).bridgeEligible).toBe(false);
});
test("catalog cache shares only pending reads, ignores older completions and separates accounts", async () => {
  const session = {} as Session,
    other = {} as Session;
  const empty = { adapters: [], sources: [] },
    configured = { ...empty, sources: [saved] };
  const older = Promise.withResolvers<Catalog>(),
    newer = Promise.withResolvers<Catalog>();
  const read = vi
    .fn()
    .mockReturnValueOnce(older.promise)
    .mockReturnValueOnce(newer.promise)
    .mockResolvedValue(empty);
  const first = loadCatalog(session, 1, read);
  expect(loadCatalog(session, 1, read)).toBe(first);
  const next = loadCatalog(session, 2, read);
  older.resolve(empty);
  await first;
  expect(loadCatalog(session, 2, read)).toBe(next);
  expect(showPromo(false, await loadCatalog(other, 2, read))).toBe(true);
  newer.resolve(configured);
  expect(showPromo(false, await next)).toBe(false);
  expect(families(await next)[0]?.provider).toBe("onemira");
  expect(showPromo(false, await loadCatalog(session, 2, read))).toBe(true);
  expect(showPromo(true, await loadCatalog(session, 3, read))).toBe(false);
  expect(
    showPromo(
      false,
      await loadCatalog(session, 4, async () => {
        throw new Error();
      }),
    ),
  ).toBe(false);
});

test("the last good catalog survives refresh failures only within the signed-in session", () => {
  const session = { signedIn: true } as Session,
    data = { adapters: [], sources: [saved] };
  const loaded = catalogResult(session, 1, data);
  const stale = catalogResult(session, 2, null, loaded);
  expect(stale.data).toBe(data);
  expect(stale.stale).toBe(true);
  expect(catalogResult(session, 3, null, stale).data).toBe(data);
  expect(catalogResult(session, 4, { adapters: [], sources: [] }, stale)).toMatchObject({
    stale: false,
    data: { sources: [] },
  });
  expect(catalogResult({ ...session }, 2, null, loaded).data).toBeNull();
  expect(catalogResult({ signedIn: false } as Session, 2, null, loaded).data).toBeNull();
});

test("the Essential editor requires a fresh token for field and tool changes", () => {
  const tools = { list: "list", detail: "detail" };
  const draft = initial("essential", {
    ...saved,
    provider: "essential",
    paths: ["essential-mcp"],
    options: { ...saved.options, tools },
  });
  expect(complete(draft)).toBe(true);
  for (const change of [{ cursorArg: "after" }, { list: "another" }]) {
    draft.options = { ...draft.options, tools: { ...tools, ...change } };
    expect(complete(draft)).toBe(false);
    expect(complete({ ...draft, token: "new" })).toBe(true);
  }
});

test("Omi callback addresses encode the UID as one parameter and Pocket addresses stay unchanged", () => {
  const url = "https://mimi.test/api/hooks/recorders/omi/wh_test";
  expect(webhookAddress(url, "a+b&c?")).toBe(url + "?uid=a%2Bb%26c%3F");
  expect(webhookAddress(url + "/memory", "a b")).toBe(url + "/memory?uid=a%20b");
  expect(webhookAddress("https://mimi.test/pocket", null)).toBe("https://mimi.test/pocket");
});
