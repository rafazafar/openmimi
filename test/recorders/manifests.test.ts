import { expect, test } from "vitest";
import { catalog, cloudPath, descriptor, manifests } from "../../shared/recorders/catalog";
import { PROVIDERS } from "../../shared/recorders/types";
import { cloud } from "../../worker/recorders/providers";
import { readQuery, preferences } from "../../worker/recorders/query";
import type { Source } from "../../worker/recorders/config";

test("path identifiers are unique across providers", () => {
  expect(new Set(catalog.map((path) => path.id)).size).toBe(catalog.length);
});
for (const provider of PROVIDERS) {
  test(`${provider} implements its declared import capabilities`, async () => {
    const manifest = manifests[provider];
    const paths = manifest.paths.map((path) => path.id);
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) expect(descriptor(path).provider).toBe(provider);
    expect(Boolean(manifest.localKind)).toBe(
      manifest.paths.some((p) => p.runtime === "local" || p.runtime === "both"),
    );
    expect(Boolean(manifest.webhookSecret)).toBe(manifest.paths.some((p) => p.flags.includes("webhooks")));
    for (const path of manifest.paths) if (path.picker) expect(path.runtime).toBe("local");
    expect(!!manifest.storageFiles).toBe(provider === "storage");
    expect(!!manifest.bridgeExample).toBe(manifest.paths.some((path) => path.bridge));
    expect(!!manifest.webhookMode).toBe(!!manifest.webhookSecret);
    const hosted = cloudPath(provider, paths);
    const source: Source = {
      provider,
      paths,
      id: "test",
      userId: "test",
      local: false,
      audioHosts: [],
      secrets: {},
      endpoint: "https://example.test/mcp",
      tools: { list: "list", detail: "detail" },
    };
    expect(readQuery(source, {}).kind).toBe(manifest.defaultKind);
    expect(() => readQuery(source, { kind: "unknown" })).toThrow();
    expect(() => preferences(source, { audio: true })).toThrow();
    expect(() => cloud(source)).toThrow();
    expect(Boolean(manifest.credential)).toBe(Boolean(hosted));
    if (!hosted || !manifest.credential) return;
    source.secrets[manifest.credential] = "test-key";
    const adapter = cloud(source);
    try {
      expect(adapter.descriptor.id).toBe(hosted.id);
      expect(adapter.list).toBeTypeOf("function");
      expect(adapter.read).toBeTypeOf("function");
    } finally {
      await adapter.close?.();
    }
  });
}
