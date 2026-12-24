import { check, recording } from "./normalize";
import { clipPackets } from "./protocols/clip";
import { oggOpus, opusSamples } from "./protocols/oggOpus";
import type { FileSystemTransport } from "./ports";
import type { NormalizedRecording } from "./types";

// Native Blob streams do not expose async iteration in every Web runtime.
async function* chunks(file: Blob) {
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield value;
    }
  } finally {
    await reader.cancel();
  }
}
export async function clipFile(file: Blob, name: string, createdAt: number): Promise<NormalizedRecording> {
  check(file.size > 0 && file.size <= 128 * 1024 ** 2, "Select a Clip file up to 128 MiB.");
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const externalId = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("");
  let samples = 0;
  async function* packets() {
    for await (const packet of clipPackets(chunks(file))) {
      samples += opusSamples(packet);
      yield packet;
    }
  }
  const pages: BlobPart[] = [];
  let size = 0;
  for await (const page of oggOpus(packets())) {
    check((size += page.length) <= 256 * 1024 ** 2 && pages.length < 500000, "Clip recording too long.");
    pages.push(page.slice());
  }
  const blob = new Blob(pages, { type: "audio/ogg" });
  return recording(
    "clip",
    "files",
    externalId,
    name,
    createdAt,
    { duration: samples / 48000 },
    { kind: "blob", blob, size: blob.size, filename: "clip.ogg", contentType: blob.type },
  );
}

export function selectedFiles(files: File[]): FileSystemTransport {
  return {
    async list() {
      return files.map((file) => file.name);
    },
    async open(name) {
      const chosen = files.filter((file) => file.name === name);
      check(chosen.length === 1, "Select exactly one matching file.");
      return chosen[0]!;
    },
  };
}
