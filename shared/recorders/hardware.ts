import { descriptor } from "./catalog";
import { check, recording } from "./normalize";
import type { GattTransport, OpusDecoderPort, UsbTransport, WifiApTransport } from "./ports";
import { extractHda } from "./protocols/hda";
import { jensen, type JensenProfile } from "./protocols/jensen";
import { omiCapture } from "./protocols/omiGatt";
import { pocketLibre, type PocketOptions } from "./protocols/pocketLibre";
import { wavHeader } from "./protocols/wav";
import type { NormalizedRecording, RecorderAdapter } from "./types";

const max = 256 * 1024 ** 2;
function buffer() {
  const parts: BlobPart[] = [];
  let size = 0;
  return {
    add(chunk: Uint8Array) {
      check((size += chunk.length) <= max, "Device recording exceeds 256 MiB.");
      parts.push(chunk.slice());
    },
    finish(wav = false) {
      check(size, "Empty recording.");
      return new Blob(wav ? [wavHeader(size), ...parts] : parts, { type: wav ? "audio/wav" : "audio/mpeg" });
    },
  };
}
function audio(blob: Blob, filename: string) {
  return { kind: "blob" as const, blob, size: blob.size, filename, contentType: blob.type };
}
export function omiGatt(port: GattTransport, decoder?: OpusDecoderPort): RecorderAdapter {
  return { descriptor: descriptor("omi-gatt"), capture: (signal) => omiCapture(port, decoder, signal) };
}
export async function captureWav(
  adapter: RecorderAdapter,
  signal: AbortSignal,
  onAudio?: (pcm: Uint8Array) => void,
): Promise<NormalizedRecording> {
  check(adapter.descriptor.id === "omi-gatt" && adapter.capture);
  const start = Date.now(),
    pcm = buffer();
  try {
    for await (const chunk of adapter.capture(signal)) {
      pcm.add(chunk);
      if (chunk.byteLength) onAudio?.(chunk);
    }
  } catch (e) {
    if (!signal.aborted || signal.reason !== "save") throw e;
  }
  check(signal.reason === "save", "Capture interrupted.");
  const blob = pcm.finish(true);
  return recording(
    "omi",
    "live",
    crypto.randomUUID(),
    "Omi live",
    start,
    { duration: (blob.size - 44) / 32000 },
    audio(blob, "live.wav"),
  );
}

export async function pocketDevice(
  port: GattTransport,
  options: PocketOptions,
  signal: AbortSignal,
  ap?: WifiApTransport,
): Promise<RecorderAdapter> {
  const client = await pocketLibre(port, options, signal);
  let files: Awaited<ReturnType<typeof client.list>> = [];
  return {
    descriptor: { ...descriptor("pocket-libre"), state: "available", reason: undefined },
    close: client.close,
    async list(q) {
      check(q.start);
      files = await client.list(q.start);
      return { items: files.map((f) => ({ kind: "files", externalId: f.timestamp })) };
    },
    async read(ref) {
      const file = files.find((f) => f.timestamp === ref.externalId);
      check(file, "Select a listed file.");
      const data = buffer();
      for await (const chunk of client.download(file, ap)) data.add(chunk);
      const title = "Pocket " + file.timestamp;
      return recording(
        "pocket",
        "files",
        file.timestamp,
        title,
        undefined,
        {},
        audio(data.finish(), file.timestamp + ".mp3"),
      );
    },
  };
}

export async function hiDock(port: UsbTransport, profile: JensenProfile, signal?: AbortSignal) {
  return jensenAdapter(await jensen(port, profile, signal));
}
function jensenAdapter(client: Awaited<ReturnType<typeof jensen>>): RecorderAdapter {
  let files: Awaited<ReturnType<typeof client.list>> = [];
  return {
    descriptor: { ...descriptor("hidock-jensen"), state: "available", reason: undefined },
    close: client.close,
    async list() {
      files = await client.list();
      return { items: files.map((f) => ({ kind: "files", externalId: f.name })) };
    },
    async read(ref) {
      const file = files.find((f) => f.name === ref.externalId);
      check(file && file.size <= max, "Choose a listed HiDock file up to 256 MiB.");
      const chunks: Uint8Array[] = [];
      await client.download(file, async (v) => {
        chunks.push(v);
      });
      const data = buffer();
      for await (const chunk of extractHda(file.name, chunks)) data.add(chunk);
      return recording(
        "hidock",
        "files",
        file.name,
        file.name,
        undefined,
        {},
        audio(data.finish(), file.name.replace(/\.hda$/i, ".mp3")),
      );
    },
  };
}
