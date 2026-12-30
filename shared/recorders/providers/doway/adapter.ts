import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { descriptor } from "../../catalog";
import { recording } from "../../normalize";
import type { GattTransport } from "../../ports";
import type { Query, RecorderAdapter, Reference, Selection } from "../../types";
import {
  DOWAY,
  DowayError,
  command,
  dowayAudio,
  entry,
  fileRequest,
  requireDoway,
  response,
  sizeAt,
  type DowayFile,
} from "../../protocols/doway";

export type DowayOptions = {
  unofficial: boolean;
  experimental: boolean;
  progress?(received: number, total: number, retries: number): void;
};
type Port = GattTransport & { live: boolean; name?: string; close(): void };
type Open = (signal: AbortSignal) => Promise<Port>;
export type DowayInfo = {
  firmware: string;
  tested: boolean;
  battery?: number;
  live: boolean;
  active: boolean;
};
const interrupted = () => new DowayError("interrupted");

// The timer covers connection, discovery and notifications. A large transfer can
// take many minutes. Only time without a useful response counts towards the limit.
async function session<T>(open: Open, signal: AbortSignal, run: (link: Session) => Promise<T>) {
  signal.throwIfAborted();
  const end = new AbortController();
  const cancel = AbortSignal.any([signal, end.signal]);
  const failure = Promise.withResolvers<never>();
  const abort = () => failure.reject(cancel.reason);
  cancel.addEventListener("abort", abort, { once: true });
  let port: Port | undefined;
  let expires = Date.now() + 15000;
  const touch = () => {
    expires = Date.now() + 8000;
  };
  const timeout = setInterval(() => {
    if (Date.now() >= expires) end.abort(interrupted());
  }, 1000);
  async function start() {
    port = await open(cancel);
    if (cancel.aborted) {
      port.close();
      cancel.throwIfAborted();
    }
    touch();
    return run(new Session(port, cancel, touch, (error) => end.abort(error)));
  }
  try {
    return await Promise.race([start(), failure.promise]);
  } finally {
    clearInterval(timeout);
    cancel.removeEventListener("abort", abort);
    port?.close();
    end.abort();
  }
}

// There is no request ID. Only one command can own the notification streams.
class Session {
  private receive?: (id: string, value: Uint8Array) => void;
  constructor(
    private port: Port,
    private signal: AbortSignal,
    private touch: () => void,
    private fail: (error: unknown) => void,
  ) {}
  private async listen(id: string) {
    this.signal.throwIfAborted();
    const stream = await this.port.subscribe(DOWAY.service, id, this.signal);
    const pump = async () => {
      try {
        for await (const bytes of stream) {
          if (this.signal.aborted) return;
          this.receive?.(id, bytes);
        }
        this.fail(interrupted());
      } catch (error) {
        this.fail(error instanceof DowayError ? error : interrupted());
      }
    };
    void pump();
  }

  private async exchange(
    request: Uint8Array,
    accept: (payload: Uint8Array) => boolean = () => true,
    data?: (bytes: Uint8Array) => boolean,
  ) {
    this.signal.throwIfAborted();
    requireDoway(!this.receive);
    const result = Promise.withResolvers<Uint8Array>();
    this.receive = (id, bytes) => {
      if (id === DOWAY.file) {
        requireDoway(data);
        this.touch();
        if (data(bytes)) result.resolve(bytes);
        return;
      }
      const { code, payload } = response(bytes);
      if (code !== request[3]) return;
      this.touch();
      if (accept(payload)) result.resolve(payload);
    };
    try {
      await this.port.write(DOWAY.service, DOWAY.command, request);
      return await result.promise;
    } finally {
      this.receive = undefined;
    }
  }

  async identify(previous?: string) {
    await this.listen(DOWAY.reply);
    const serial = await this.exchange(command(1));
    requireDoway(serial.length === 10 && serial.some((b) => b !== 0 && b !== 255), "unsupported");
    const version = await this.exchange(command(2));
    const firmware = String.fromCharCode(...version).replace(/[\0 ]+$/, "");
    requireDoway(version.length === 16 && /^\d{6}$/.test(firmware), "unsupported");
    const status = await this.exchange(command(5));
    requireDoway(status.length === 52 || status.length === 30, "unsupported");
    // Keep the identifier local. The upload uses the MP3 content hash.
    const identity = bytesToHex(serial) + ":" + firmware;
    requireDoway(!previous || identity === previous, "changed");
    const info: DowayInfo = {
      firmware,
      tested: this.port.name === "X Note" && firmware === "228344" && status.length === 52,
      live: this.port.live,
      active: status[status.length === 52 ? 10 : 12] === 1,
      battery: status[9]! <= 100 ? status[9] : undefined,
    };
    // Acknowledge the recorder's own version to keep the connection open.
    const confirmation = new Uint8Array(17);
    confirmation.set(version);
    const reply = await this.exchange(command(3, confirmation));
    requireDoway(reply.length === 1 && reply[0] === 0, "unsupported");
    return { info, identity };
  }

  async list() {
    const files = new Map<string, DowayFile>();
    await this.exchange(command(10), (payload) => {
      if (payload.length === 1 && payload[0] === 2) return true;
      const file = entry(payload);
      requireDoway(files.size < 10000 && !files.has(file.externalId));
      files.set(file.externalId, file);
      return false;
    });
    return files;
  }

  async transfer(file: DowayFile, buffer: Uint8Array, progress: { received: number }, notify: () => void) {
    await this.listen(DOWAY.file);
    const start = Math.max(0, progress.received - 4096);
    let position = start,
      accepted = false,
      eof = false;
    // The browser delivers the control and file queues independently.
    await this.exchange(
      fileRequest(file, start),
      (p) => {
        if (p.length === 1 && p[0] === 1) throw new DowayError("unavailable");
        if (!accepted) {
          requireDoway(p.length === 5 && p[0] === 0);
          requireDoway(sizeAt(p, 1) === file.size, "changed");
          accepted = true;
          return false;
        }
        requireDoway(!eof && p.length === 1 && p[0] === 2);
        eof = true;
        return position === file.size;
      },
      (bytes) => {
        requireDoway(accepted && bytes.length && position + bytes.length <= file.size);
        for (let i = 0; i < bytes.length && position + i < progress.received; i++)
          requireDoway(bytes[i] === buffer[position + i], "changed");
        buffer.set(bytes, position);
        position += bytes.length;
        progress.received = Math.max(position, progress.received);
        notify();
        return eof && position === file.size;
      },
    );
  }

  // Ending the local copy leaves the physical recorder running.
  async segment(stop: AbortSignal, onBytes: (count: number) => void) {
    stop.throwIfAborted();
    const parts: BlobPart[] = [];
    let count = 0;
    this.receive = (id, bytes) => {
      if (id !== DOWAY.live || !bytes.length || stop.aborted) return;
      this.touch();
      count += bytes.length;
      requireDoway(count <= DOWAY.limit);
      parts.push(bytes.slice());
      onBytes(count);
    };
    await this.listen(DOWAY.live);
    if (!stop.aborted)
      await new Promise<void>((resolve) => {
        const done = () => {
          stop.removeEventListener("abort", done);
          this.signal.removeEventListener("abort", done);
          resolve();
        };
        stop.addEventListener("abort", done);
        this.signal.addEventListener("abort", done);
        if (this.signal.aborted) done();
      });
    this.signal.throwIfAborted();
    requireDoway(stop.reason === "save" && count > 0, "interrupted");
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }
}

function normalize(bytes: Uint8Array<ArrayBuffer>, createdAt: number, name: string, live = false) {
  const { data, duration } = dowayAudio(bytes, live);
  const blob = new Blob([data], { type: "audio/mpeg" });
  const title = live ? "Live audio" : name.replace(/^(....)(..)(..)(..)(..)(..)$/, "$1-$2-$3 $4:$5:$6");
  return recording(
    "doway",
    "files",
    bytesToHex(sha256(data)),
    "DOWAY " + title,
    Math.min(createdAt, Date.now()),
    { duration },
    { kind: "blob", blob, filename: name + ".mp3", contentType: blob.type, size: blob.size },
  );
}

export function dowayAdapter(open: Open, options: DowayOptions, signal: AbortSignal) {
  requireDoway(options.unofficial && options.experimental, "unsupported");
  let identity: string | undefined,
    busy = false;
  let files = new Map<string, DowayFile>();
  const end = new AbortController();
  const lifetime = AbortSignal.any([signal, end.signal]);
  async function connect<T>(cancel: AbortSignal, action: (link: Session, info: DowayInfo) => Promise<T>) {
    requireDoway(!busy, "unavailable");
    busy = true;
    try {
      return await session(open, cancel, async (link) => {
        const device = await link.identify(identity);
        identity = device.identity;
        return action(link, device.info);
      });
    } finally {
      busy = false;
    }
  }
  async function list(query: Query = {}, cancel = lifetime) {
    requireDoway(!query.kind || query.kind === "files");
    return connect(AbortSignal.any([lifetime, cancel]), async (link, info) => {
      files = await link.list();
      return { info, items: [...files.values()].sort((a, b) => b.createdAt - a.createdAt) };
    });
  }
  async function read(ref: Reference, selection: Selection = {}, cancel = lifetime) {
    const file = files.get(ref.externalId);
    const active = AbortSignal.any([lifetime, cancel]);
    active.throwIfAborted();
    requireDoway(
      file && ref.kind === "files" && file.size > 0 && file.size <= DOWAY.limit && selection.audio !== false,
      "unavailable",
    );
    const bytes = new Uint8Array(file.size),
      progress = { received: 0 };
    for (let retry = 0; ; retry++) {
      active.throwIfAborted();
      const notify = () => options.progress?.(progress.received, file.size, retry);
      notify();
      try {
        await connect(active, async (link, info) => {
          requireDoway(!info.active, "active");
          const entries = await link.list();
          requireDoway(entries.get(file.externalId)?.size === file.size, "changed");
          await link.transfer(file, bytes, progress, notify);
        });
        active.throwIfAborted();
        return normalize(bytes, file.createdAt, file.externalId);
      } catch (error) {
        active.throwIfAborted();
        if (
          retry >= 3 ||
          !(
            (error instanceof DowayError && error.code === "interrupted") ||
            (error instanceof DOMException && error.name === "NetworkError")
          )
        )
          throw error;
      }
      await new Promise((r) => setTimeout(r, 500 * (retry + 1)));
    }
  }
  async function captureSegment(stop: AbortSignal, onBytes: (count: number) => void) {
    return connect(lifetime, async (link, info) => {
      requireDoway(info.active && info.live && info.tested, "unavailable");
      const now = Date.now();
      return normalize(await link.segment(stop, onBytes), now, "live-" + now, true);
    });
  }
  const adapter = {
    descriptor: { ...descriptor("doway-gatt"), state: "available", reason: undefined },
    list,
    read,
    async close() {
      end.abort();
    },
  } satisfies RecorderAdapter;
  return { ...adapter, captureSegment };
}
