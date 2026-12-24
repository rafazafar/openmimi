import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { principal } from "../../worker/recorders/config";
import {
  maintenance,
  owned,
  readSecret,
  resolveSource,
  rotate,
  save,
} from "../../worker/recorders/connections";
import { keyring, open, seal } from "../../worker/recorders/crypto";
import { cleanup } from "../../worker/recorders/sync";

const key = (v: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(v)));
const k1 = "k1:" + key(1),
  k2 = "k2:" + key(2);
const ring = (ENCRYPTION_KEY?: string) => keyring({ ENCRYPTION_KEY });
const row = { user_id: "u", provider: "omi", id: "id" };
test("strict canonical 256-bit ring, including rejection of malformed inactive keys", async () => {
  for (const input of [
    undefined,
    "",
    ":",
    "bad key:" + key(1),
    k1 + ",",
    k1 + "," + k1,
    k1 + ":extra",
    "k1:AAAA",
    k1.slice(0, -1),
    k1.slice(0, -2) + "B=",
  ])
    await expect(ring(input)).rejects.toMatchObject({ status: 503, code: "encryption_unavailable" });
});
test("the same root isolates integrations, purposes and key IDs", async () => {
  const keys = await ring(k1 + ",alias:" + key(1));
  const params = { name: "AES-GCM", iv: crypto.getRandomValues(new Uint8Array(12)) };
  const first = await keys.derive("k1", "recorder", "credentials");
  expect(first.extractable).toBe(false);
  const input = new TextEncoder().encode("test");
  const ciphertext = await crypto.subtle.encrypt(params, first, input);
  const same = await (await ring(k1)).derive("k1", "recorder", "credentials");
  expect(new Uint8Array(await crypto.subtle.decrypt(params, same, ciphertext))).toEqual(input);
  for (const other of [
    await keys.derive("k1", "calendar", "credentials"),
    await keys.derive("k1", "recorder", "webhook_secret"),
    await keys.derive("alias", "recorder", "credentials"),
  ])
    await expect(crypto.subtle.decrypt(params, other, ciphertext)).rejects.toThrow();
});
test("GCM binds every field and key ID, authenticates IV and tag, and rotates without fallback", async () => {
  const first = await ring(k1),
    both = await ring(" " + k2 + ", " + k1 + " ,alias:" + key(1));
  const text = JSON.stringify({ unicode: "音声 🎤" });
  const a = await seal(first, row, "credentials", text),
    b = await seal(first, row, "credentials", text);
  expect(a.iv).not.toBe(b.iv);
  expect(atob(a.iv)).toHaveLength(12);
  expect(a.ciphertext).not.toBe(b.ciphertext);
  expect(await open(both, row, "credentials", a)).toBe(text);
  expect((await seal(both, row, "credentials", text)).keyId).toBe("k2");
  const corrupt = { code: "decryption_failed", status: 503 };
  for (const change of [{ id: "other" }, { user_id: "other" }, { provider: "pocket" }])
    await expect(open(both, { ...row, ...change }, "credentials", a)).rejects.toMatchObject(corrupt);
  for (const change of [
    { keyId: "alias" },
    { iv: b.iv },
    { iv: "*" },
    { ciphertext: b.ciphertext },
    { ciphertext: a.ciphertext.slice(4) },
  ])
    await expect(open(both, row, "credentials", { ...a, ...change })).rejects.toMatchObject(corrupt);
  await expect(open(both, row, "webhook_secret", a)).rejects.toMatchObject(corrupt);
  await expect(open(await ring(k2), row, "credentials", a)).rejects.toMatchObject(corrupt);
  await expect(open(await ring("k1:" + key(2)), row, "credentials", a)).rejects.toMatchObject(corrupt);
});
test("maintenance rewraps all purposes, does not extend grace or restore superseded secrets", async () => {
  await env.DB.prepare("INSERT INTO users(id,name,created_at) VALUES ('everyone','Everyone',1)").run();
  const old = { ...env, ENCRYPTION_KEY: k1 },
    both = { ...env, ENCRYPTION_KEY: k2 + "," + k1 };
  const final = { ...env, ENCRYPTION_KEY: k2 },
    origin = "https://mimi.test";
  const user = await principal(env, await resolveSource(env, "omi", "everyone", "metadata"));
  const created = await save(old, user, origin, {
    label: "Omi",
    provider: "omi",
    options: { uid: "id" },
    paths: ["omi-rest", "omi-push"],
    credentials: { OMI_API_KEY: "sentinel-credential" },
  });
  const id = created.connection.id,
    get = () => owned(env, id, user.id);
  const rotated = await rotate(old, await get(), origin);
  const before = await get();
  const stored = JSON.stringify(await env.DB.prepare("SELECT * FROM recorder_connections").first());
  for (const secret of ["sentinel-credential", created.webhookSecret!, rotated.webhookSecret])
    expect(stored).not.toContain(secret);
  expect(await maintenance(both)).toMatchObject({ rewrapped: 1, failed: 0 });
  expect(await get()).toEqual(before);
  expect(await readSecret(final, before, "previous_webhook_secret")).toBe(created.webhookSecret);
  expect(await readSecret(final, before, "webhook_secret")).toBe(rotated.webhookSecret);
  expect(await readSecret(final, before, "credentials")).toContain("sentinel-credential");
  const [latest] = await Promise.all([
    rotate(both, before, origin),
    maintenance({ ...env, ENCRYPTION_KEY: k1 + "," + k2 }),
  ]);
  const after = await get();
  expect(await readSecret(both, after, "webhook_secret")).toBe(latest.webhookSecret);
  expect(await readSecret(both, after, "previous_webhook_secret")).toBe(rotated.webhookSecret);
  await maintenance(final, latest.previousValidUntil);
  expect((await get()).rotated_at).toBe(latest.rotatedAt);
  await maintenance({ ...env, ENCRYPTION_KEY: "" }, latest.previousValidUntil + 1);
  expect((await get()).rotated_at).toBeNull();
  // The concurrent rotation may have left this fixture on either key.
  await env.DB.prepare("DELETE FROM recorder_connections WHERE id=?").bind(id).run();
});

test("key maintenance bounds failed pages, resumes at later rows and wraps to earlier failures", async () => {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO users(id,name,created_at) VALUES ('everyone','Everyone',1)",
  ).run();
  const first = await ring(k1);
  const count = () =>
    env.DB.prepare(
      "SELECT count(*) AS n FROM recorder_connections WHERE credentials_key_id='k2'",
    ).first<number>("n");
  const before = await count();
  const rows = await Promise.all(
    Array.from({ length: 77 }, async (_, i) => {
      const id = "rc_" + i.toString(16).padStart(64, "0");
      const secret = await seal(
        first,
        { id, user_id: "everyone", provider: "omi" },
        "credentials",
        '{"OMI_API_KEY":"saved"}',
      );
      return env.DB.prepare(
        `INSERT INTO recorder_connections (id,user_id,label,provider,paths,created_at,updated_at,
      credentials_key_id,credentials_iv,credentials_ciphertext) VALUES (?,'everyone','Omi','omi','["omi-rest"]',0,0,'k1',?,?)`,
      ).bind(id, secret.iv, i < 75 ? "corrupt" : secret.ciphertext);
    }),
  );
  await env.DB.batch(rows);
  const config = { ...env, ENCRYPTION_KEY: k2 + "," + k1 };
  expect(await maintenance(config)).toEqual({ rewrapped: 0, skipped: 0, failed: 50 });
  expect(await count()).toBe(before);
  expect(await maintenance(config)).toEqual({ rewrapped: 2, skipped: 0, failed: 25 });
  expect(await maintenance(config)).toEqual({ rewrapped: 0, skipped: 0, failed: 50 });
  expect(await count()).toBe(before! + 2);
});

test("retention discards expired captures before a maintenance failure", async () => {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO users(id,name,created_at) VALUES ('everyone','Everyone',1)",
  ).run();
  await env.DB.prepare(
    `INSERT INTO recorder_sessions(id,user_id,source_id,session_id,created_at,state)
    VALUES ('expired','everyone','omi','old',0,'open')`,
  ).run();
  await env.DB.prepare(
    "INSERT INTO recorder_chunks VALUES ('expired',0,'recorder-staging/expired','audio',8,'delivery')",
  ).run();
  await env.FILES.put("recorder-staging/expired", "old");
  const DB = {
    batch: env.DB.batch.bind(env.DB),
    prepare(sql: string) {
      if (sql.includes("FROM recorder_maintenance")) throw new Error("maintenance unavailable");
      return env.DB.prepare(sql);
    },
  } as D1Database;
  await expect(cleanup({ ...env, DB })).rejects.toThrow("maintenance unavailable");
  expect(await env.DB.prepare("SELECT * FROM recorder_sessions WHERE id='expired'").first()).toBeNull();
  expect(await env.FILES.head("recorder-staging/expired")).toBeNull();
});
