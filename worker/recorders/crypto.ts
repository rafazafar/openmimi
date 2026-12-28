import { decode } from "../../shared/recorders/http";
import { encryptionKeys } from "../encryption";
import { RecorderError } from "./body";

export const grace = 300000;
export const inGrace = (age: number) => age >= 0 && age <= grace;
const encoder = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const random = () => crypto.getRandomValues(new Uint8Array(32));
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
function bytes(value: string) {
  const buf = Uint8Array.from(atob(value), (s) => s.charCodeAt(0));
  if (encode(buf) !== value) throw new Error();
  return buf;
}
export const identifier = (prefix: "rc" | "wh") => prefix + "_" + hex(random());
export const proof = () => encode(random()).replaceAll("+", "-").replaceAll("/", "_").slice(0, -1);
export const tokenHash = async (token: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
export function sameHash(a: string, b: string) {
  return (
    crypto.subtle as unknown as { timingSafeEqual(x: Uint8Array, y: Uint8Array): boolean }
  ).timingSafeEqual(encoder.encode(a), encoder.encode(b));
}

export async function keyring(env: Pick<Env, "ENCRYPTION_KEY"> & { INTEGRATION_ENCRYPTION_KEY?: string }) {
  try {
    let raw = env.ENCRYPTION_KEY;
    if (!raw && env.INTEGRATION_ENCRYPTION_KEY) {
      const candidate = env.INTEGRATION_ENCRYPTION_KEY.trim();
      raw = candidate.includes(":") ? candidate : `k1:${candidate}`;
    }
    return await encryptionKeys({ ENCRYPTION_KEY: raw });
  } catch {
    throw new RecorderError(
      503,
      "encryption_unavailable",
      "Set ENCRYPTION_KEY on the Worker to use recorder secrets.",
    );
  }
}
export type Ring = Awaited<ReturnType<typeof keyring>>;
export const purposes = ["credentials", "webhook_secret", "previous_webhook_secret"] as const;
export type Purpose = (typeof purposes)[number];
export type SecretPurpose = Purpose | "oauth_client_secret" | "oauth_verifier";
export type Envelope = { ciphertext: string; iv: string; keyId: string };
type Binding = { user_id: string; id: string; provider: string };
function params(row: Binding, purpose: SecretPurpose, keyId: string, iv: Uint8Array<ArrayBuffer>) {
  const additionalData = encoder.encode(
    JSON.stringify(["openmimi.recorder.v1", row.user_id, row.id, row.provider, purpose, keyId]),
  );
  return { name: "AES-GCM", tagLength: 128, additionalData, iv };
}
export async function seal(
  ring: Ring,
  row: Binding,
  purpose: SecretPurpose,
  text: string,
): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    keyId = ring.active;
  const result = await crypto.subtle.encrypt(
    params(row, purpose, keyId, iv),
    await ring.derive(keyId, "recorder", purpose),
    encoder.encode(text),
  );
  return { ciphertext: encode(new Uint8Array(result)), iv: encode(iv), keyId };
}
export const corrupt = () =>
  new RecorderError(
    503,
    "decryption_failed",
    "Recorder secrets could not be opened. Check the Worker keyring.",
  );
export async function open(ring: Ring, row: Binding, purpose: SecretPurpose, value: Envelope) {
  try {
    const key = await ring.derive(value.keyId, "recorder", purpose),
      iv = bytes(value.iv);
    if (iv.length !== 12) throw corrupt();
    const text = decode(
      new Uint8Array(
        await crypto.subtle.decrypt(params(row, purpose, value.keyId, iv), key, bytes(value.ciphertext)),
      ),
    );
    if ((purpose === "webhook_secret" || purpose === "previous_webhook_secret") && !/^[\w-]{43}$/.test(text))
      throw corrupt();
    return text;
  } catch {
    throw corrupt();
  }
}
