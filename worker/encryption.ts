const encoder = new TextEncoder();

/** The first entry is active. Reject the entire ring if any entry is invalid. */
export async function encryptionKeys(env: Pick<Env, "ENCRYPTION_KEY">) {
  const roots = new Map<string, CryptoKey>();
  for (const entry of (env.ENCRYPTION_KEY ?? "").split(",")) {
    const [id, material, ...rest] = entry.trim().split(":");
    if (!id || !/^[\w-]{1,32}$/.test(id) || roots.has(id) || rest.length || material?.length !== 44)
      throw new Error("Invalid encryption keyring");
    const raw = atob(material);
    if (raw.length !== 32 || btoa(raw) !== material) throw new Error("Invalid encryption key");
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    roots.set(id, await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"]));
  }

  return {
    active: roots.keys().next().value!,
    // These names are part of the storage format. Use stable identifiers, never display labels.
    derive(id: string, integration: string, purpose: string) {
      const root = roots.get(id);
      if (!root) throw new Error("Unknown encryption key");
      const info = encoder.encode(JSON.stringify(["openmimi.encryption.v1", integration, purpose, id]));
      return crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info },
        root,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    },
  };
}
