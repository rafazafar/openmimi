import { expect, test } from "vitest";
import { catalog, descriptor } from "../../shared/recorders/catalog";
import { PROVIDERS } from "../../shared/recorders/types";
import { families, showPromo, type Source } from "../../src/recorders/families";

const empty = { sources: [], adapters: [] };
const pocket: Source = {
  managedBy: "env",
  status: "managed",
  label: "desk",
  lastError: null,
  lastSyncAt: null,
  id: "desk",
  provider: "pocket",
  paths: ["pocket-rest", "pocket-push"],
  audio: false,
  cloud: true,
};

test("only a successful check with no sources shows an undismissed promo", () => {
  expect(showPromo(false)).toBe(false);
  expect(showPromo(false, null)).toBe(false);
  expect(showPromo(false, { ...empty, envError: true })).toBe(false);
  expect(showPromo(false, empty)).toBe(true);
  expect(showPromo(true, empty)).toBe(false);
  expect(showPromo(false, { sources: [{ ...pocket, paths: [] }], adapters: catalog })).toBe(false);
});

test("static families cover all catalog paths even with a failed or empty response", () => {
  const tiles = families();
  expect(families(null)).toEqual(tiles);
  expect(families(empty)).toEqual(tiles);
  expect(tiles.map((f) => f.provider)).toEqual(PROVIDERS);
  expect(tiles.flatMap((f) => f.paths)).toEqual(catalog);
  expect(tiles.find((f) => f.provider === "omi")?.capabilities).toEqual([
    "audio",
    "transcript",
    "summary",
    "live",
    "webhooks",
  ]);
  const plaud = tiles.find((f) => f.provider === "plaud")!;
  expect(plaud.models).toEqual(descriptor("plaud-mcp").models);
  expect(plaud.paths.find((d) => d.state === "stub")?.id).toBe("plaud-embedded");
  expect(tiles.find((f) => f.provider === "hidock")?.paths[0]).toMatchObject({
    unofficial: true,
    experimental: true,
  });
});

test("configured families come first and retain each source once, including those missing credentials", () => {
  const sources = [pocket, { ...pocket, id: "pending", paths: [], cloud: false }];
  const tiles = families({ sources, adapters: [descriptor("pocket-rest")] });
  expect(tiles[0]?.provider).toBe("pocket");
  expect(tiles[0]?.sources).toHaveLength(2);
  expect(families({ sources: [sources[1]!], adapters: [] })[0]).toMatchObject({
    provider: "pocket",
    sources: [sources[1]],
  });
  expect(tiles.flatMap((f) => f.sources)).toEqual(sources);
  expect(tiles[0]?.paths.map((d) => d.standing)).toEqual(["official", "official", "unofficial"]);
  expect(tiles[0]?.capabilities).toEqual(["audio", "transcript", "summary", "webhooks"]);
});

test("server capabilities override matching paths without removing other devices", () => {
  const clip = descriptor("clip-usb");
  const tiles = families({
    sources: [],
    adapters: [{ ...clip, capabilities: { ...clip.capabilities, audio: false } }],
  });
  expect(tiles).toHaveLength(PROVIDERS.length);
  expect(tiles.find((f) => f.provider === "clip")?.capabilities).toEqual([]);
});
