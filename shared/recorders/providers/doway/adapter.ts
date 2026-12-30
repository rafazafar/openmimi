import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { descriptor } from "../../catalog";
import { recording } from "../../normalize";
import type { GattTransport } from "../../ports";
import type { NormalizedRecording, Query, RecorderAdapter, Reference, Selection } from "../../types";
import {
  DOWAY,
  DowayError,
  command,
  dowayAudio,
  entry,
  fileRequest,
  freeFraction,
  lostDowayConnection,
  removeRequest,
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
  free?: number;
  cleanup: boolean;
};
export type VerifyDoway = (record: NormalizedRecording, signal: AbortSignal) => Promise<boolean>;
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
  const touch = (timeout = 8000) => {
    expires = Date.now() + timeout;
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
    private touch: (timeout?: number) => void,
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
    const tested = this.port.name === "X Note" && firmware === "228344" && status.length === 52;
    const info: DowayInfo = {
      firmware,
      tested,
      cleanup: tested && status[10] === 0,
      free: tested ? freeFraction(status) : undefined,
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

  async verify(record: NormalizedRecording, verify: VerifyDoway) {
    // Saving the MP3 can take longer than a Bluetooth exchange. A disconnect
    // or cancellation still invalidates this session while the server works.
    this.touch(Infinity);
    try {
      requireDoway((await verify(record, this.signal)) === true, "unverified");
    } finally {
      this.touch();
    }
    this.signal.throwIfAborted();
  }

  async idleStatus() {
    const status = await this.exchange(command(5));
    requireDoway(status.length === 52 && status[10] === 0, "active");
    return status;
  }

  async remove(file: DowayFile) {
    const request = removeRequest(file);
    const stage = await this.exchange(request);
    requireDoway(stage.length === 1 && stage[0] === 0, "uncertain");
    const commit = await this.exchange(request);
    requireDoway(commit.length === 1 && commit[0] === 1, "uncertain");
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
    "Doway " + title,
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
  let cleanupEnabled = false;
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
      cleanupEnabled = info.cleanup;
      return listing(info);
    });
  }
  function listing(info: DowayInfo) {
    return { info, items: [...files.values()].sort((a, b) => b.createdAt - a.createdAt) };
  }
  async function download<T>(
    ref: Reference,
    cancel: AbortSignal,
    finish: (link: Session, info: DowayInfo, file: DowayFile, record: NormalizedRecording) => Promise<T>,
    cleanup = false,
  ) {
    const file = files.get(ref.externalId);
    const active = AbortSignal.any([lifetime, cancel]);
    active.throwIfAborted();
    requireDoway(file && ref.kind === "files" && file.size > 0 && file.size <= DOWAY.limit, "unavailable");
    const bytes = new Uint8Array(file.size),
      progress = { received: 0 };
    let transferred = false;
    for (let retry = 0; ; retry++) {
      active.throwIfAborted();
      const notify = () => options.progress?.(progress.received, file.size, retry);
      notify();
      try {
        return await connect(active, async (link, info) => {
          requireDoway(!info.active, "active");
          requireDoway(!cleanup || info.cleanup, "unsupported");
          const entries = await link.list();
          requireDoway(entries.get(file.externalId)?.size === file.size, "changed");
          await link.transfer(file, bytes, progress, notify);
          active.throwIfAborted();
          transferred = true;
          return finish(link, info, file, normalize(bytes, file.createdAt, file.externalId));
        });
      } catch (error) {
        active.throwIfAborted();
        // Never retry an upload or a deletion after losing its reply.
        if (transferred || retry >= 3 || !lostDowayConnection(error)) throw error;
        // A deletion requires every byte from the current connection. An
        // overlap alone cannot rule out a replacement with a different start.
        if (cleanup) progress.received = 0;
      }
      await new Promise((r) => setTimeout(r, 500 * (retry + 1)));
    }
  }
  async function read(ref: Reference, selection: Selection = {}, cancel = lifetime) {
    requireDoway(selection.audio !== false, "unavailable");
    return download(ref, cancel, async (_link, _info, _file, record) => record);
  }
  async function remove(selected: DowayFile, verify: VerifyDoway, cancel = lifetime, removing = () => {}) {
    requireDoway(cleanupEnabled && files.get(selected.externalId)?.size === selected.size, "unavailable");
    let sent = false;
    try {
      return await download(
        selected,
        cancel,
        async (link, info, file, record) => {
          await link.verify(record, verify);
          const before = await link.list();
          requireDoway(before.get(file.externalId)?.size === file.size, "changed");
          await link.idleStatus();
          cancel.throwIfAborted();
          removing();
          sent = true;
          cleanupEnabled = false;
          await link.remove(file);
          const after = await link.list();
          requireDoway(!after.has(file.externalId) && after.size === before.size - 1, "uncertain");
          for (const [id, f] of after) requireDoway(before.get(id)?.size === f.size, "uncertain");
          const status = await link.idleStatus();
          files = after;
          cleanupEnabled = true;
          return listing({
            ...info,
            free: freeFraction(status),
            battery: status[9]! <= 100 ? status[9] : info.battery,
          });
        },
        true,
      );
    } catch (error) {
      if (sent) throw new DowayError("uncertain");
      throw error;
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
  return { ...adapter, captureSegment, remove };
}
