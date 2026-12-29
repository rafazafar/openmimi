import { readLink } from "../links";
import { check, field, JSON_LIMIT } from "./normalize";
import type { HttpTransport } from "./ports";
import type { Query } from "./types";

export function parseRetryAfter(value: string | null, now = Date.now): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? Math.max(0, parsed - now()) : undefined;
}

export class UpstreamError extends Error {
  readonly retryAfter?: number;
  readonly wwwAuthenticate?: string;
  constructor(
    readonly status: number,
    options?: { retryAfter?: number; wwwAuthenticate?: string; message?: string },
  ) {
    super(options?.message ?? (status === 401 ? "Reconnect the recorder." : "Recorder request failed."));
    this.retryAfter = options?.retryAfter;
    this.wwwAuthenticate = options?.wwwAuthenticate;
  }
}
export function https(address: string) {
  check(
    /^https:\/\/[^/?#@]+(?:[/?]|$)/i.test(address) &&
      !/[\\#\x00-\x20\x7f]/.test(address) &&
      URL.canParse(address),
    "Invalid recorder address.",
  );
  const url = new URL(address);
  check(
    url.protocol === "https:" && !url.password && !url.hash && readLink(address),
    "Invalid recorder address.",
  );
  return address;
}
export async function bounded(stream: ReadableStream<Uint8Array> | null, max = JSON_LIMIT) {
  check(stream, "Missing body.");
  const reader = stream.getReader();
  let buffer = new Uint8Array(Math.min(max, 16384));
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw new RangeError("Body too large.");
      if (size > buffer.length) {
        const next = new Uint8Array(Math.min(max, Math.max(size, buffer.length * 2)));
        next.set(buffer);
        buffer = next;
      }
      buffer.set(value, size - value.length);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return buffer.subarray(0, size);
}
export const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
export function rest(base: string, token: string, http: HttpTransport) {
  return async (
    path: string,
    params: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const query = new URLSearchParams(params).toString();
    const response = await http(base + path + (query ? "?" + query : ""), {
      headers: { Authorization: "Bearer " + token },
      redirect: "manual",
      signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
    });
    if (!response.ok) throw new UpstreamError(response.status);
    return JSON.parse(decode(await bounded(response.body)));
  };
}
export function pathId(id: string) {
  check(
    field(id) === id && !/^\.{1,2}$/.test(id) && !/[\/\\?#%\x00-\x1f\x7f]/.test(id),
    "Invalid resource ID.",
  );
  return encodeURIComponent(id);
}
export function page(q: Query, first = 1) {
  const limit = q.limit ?? 20,
    index = Number(q.cursor ?? first);
  check(
    Number.isInteger(limit) && limit >= 1 && limit <= 100 && Number.isSafeInteger(index) && index >= first,
    "Invalid page.",
  );
  const dates: Record<string, string> = {};
  for (const [key, v] of [
    ["start_date", q.start],
    ["end_date", q.end],
  ] as const)
    if (v != null) {
      check(
        /^\d{4}-\d\d-\d\d$/.test(v) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().startsWith(v),
        "Invalid date.",
      );
      dates[key] = v;
    }
  check(!q.start || !q.end || q.start <= q.end, "Invalid date range.");
  return { limit, index, dates };
}
