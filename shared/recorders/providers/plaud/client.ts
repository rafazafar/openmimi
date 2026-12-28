import type { Summary } from "../../../minutes";
import { https, page, pathId, UpstreamError } from "../../http";
import { mcp, mcpHttp } from "../../mcp";
import { check, field, list, minutes, object } from "../../normalize";
import type { Fields, HttpTransport } from "../../ports";
import { PLAUD_MCP, plaudNoteText, plaudOAuthTools, plaudSeconds, readPlaudTranscript } from "./adapter";

export type PlaudMcpErrorKind = "unauthorized" | "rate_limited" | "transient" | "client";

export class PlaudMcpError extends UpstreamError {
  readonly kind: PlaudMcpErrorKind;
  constructor(
    status: number,
    kind: PlaudMcpErrorKind,
    options?: { retryAfter?: number; wwwAuthenticate?: string; message?: string },
  ) {
    super(status, options);
    this.kind = kind;
  }
}

export type PlaudUser = {
  id: string | null;
  label: string | null;
  email: string | null;
  name: string | null;
};

export type PlaudFileSummary = {
  id: string;
  name?: string;
  createdAt?: string | number;
  durationSeconds?: number;
};

export type PlaudFileList = {
  files: PlaudFileSummary[];
  nextPage?: number;
  nextCursor?: string;
  hasMore: boolean;
};

export type PlaudFileDetail = {
  id: string;
  name: string;
  createdAt: string | number | undefined;
  durationSeconds: number | null;
  hasTranscript: boolean;
  hasNote: boolean;
  presignedAudioUrl: string | null;
  contentType: string | null;
  filename: string | null;
};

export type PlaudMcpClientOptions = {
  endpoint?: string;
  http?: HttpTransport;
  getAccessToken: () => Promise<string>;
  refreshAccessToken?: () => Promise<string>;
};

function classifyUpstream(error: UpstreamError): PlaudMcpError {
  if (error instanceof PlaudMcpError) return error;
  const kind: PlaudMcpErrorKind =
    error.status === 401
      ? "unauthorized"
      : error.status === 429
        ? "rate_limited"
        : error.status >= 500 || error.status === 408
          ? "transient"
          : "client";
  return new PlaudMcpError(error.status, kind, {
    retryAfter: error.retryAfter,
    wwwAuthenticate: error.wwwAuthenticate,
  });
}

function optionalText(value: unknown, max = 256): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function unwrapRecord(raw: unknown): Fields {
  const row = object(raw);
  if (row.file && typeof row.file === "object" && !Array.isArray(row.file)) return object(row.file);
  if (row.data && typeof row.data === "object" && !Array.isArray(row.data)) return object(row.data);
  return row;
}

export function extractPresignedAudioUrl(file: Fields): string | null {
  const nestedAudio =
    file.audio && typeof file.audio === "object" && !Array.isArray(file.audio) ? object(file.audio) : null;
  const candidates = [
    file.presigned_url,
    file.audio_presigned_url,
    file.audio_url,
    file.download_url,
    file.file_url,
    file.media_url,
    nestedAudio?.presigned_url,
    nestedAudio?.download_url,
    nestedAudio?.url,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return https(candidate.trim());
    }
  }
  return null;
}

function hasTranscriptFlag(file: Fields): boolean {
  if (file.transcript === false || file.has_transcript === false || file.is_trans === 0) return false;
  if (file.has_transcript === true || file.is_trans === 1) return true;
  if (file.source_list != null) {
    return list(file.source_list).some((entry) => {
      const item = object(entry);
      return item.data_type === "transaction" || item.data_type === "transcript";
    });
  }
  return true;
}

function hasNoteFlag(file: Fields): boolean {
  if (
    file.summary === false ||
    file.has_summary === false ||
    file.has_note === false ||
    file.is_summary === 0
  )
    return false;
  if (file.has_summary === true || file.has_note === true || file.is_summary === 1) return true;
  if (file.note_list != null) return list(file.note_list).length > 0;
  return true;
}

function parseUser(raw: unknown): PlaudUser {
  const root = object(raw);
  const user =
    root.user && typeof root.user === "object" && !Array.isArray(root.user)
      ? object(root.user)
      : root.data && typeof root.data === "object" && !Array.isArray(root.data)
        ? object(root.data)
        : root;
  const id =
    optionalText(user.id ?? user.user_id ?? user.uid ?? user.sub, 128) ??
    (typeof user.id === "number" ? String(user.id) : null);
  const email = optionalText(user.email ?? user.mail, 256);
  const name = optionalText(user.name ?? user.nickname ?? user.display_name ?? user.username, 128);
  const label = email ?? name ?? id;
  return { id, label, email, name };
}

export function createPlaudMcpClient(options: PlaudMcpClientOptions) {
  const endpoint = https(options.endpoint ?? PLAUD_MCP);
  const http = options.http ?? fetch;
  let activeToken: string | null = null;
  let session: ReturnType<typeof mcp> | null = null;

  async function openSession(token: string) {
    if (session && activeToken === token) return session;
    await session?.close().catch(() => undefined);
    activeToken = token;
    session = mcp(mcpHttp(endpoint, token, http), plaudOAuthTools);
    return session;
  }

  async function withRetry<T>(run: (client: ReturnType<typeof mcp>) => Promise<T>): Promise<T> {
    const token = await options.getAccessToken();
    try {
      const client = await openSession(token);
      return await run(client);
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error;
      const typed = classifyUpstream(error);
      if (typed.kind === "unauthorized" && options.refreshAccessToken) {
        await session?.close().catch(() => undefined);
        session = null;
        activeToken = null;
        const fresh = await options.refreshAccessToken();
        try {
          const client = await openSession(fresh);
          return await run(client);
        } catch (retryError) {
          if (retryError instanceof UpstreamError) throw classifyUpstream(retryError);
          throw retryError;
        }
      }
      throw typed;
    }
  }

  return {
    async getCurrentUser(signal?: AbortSignal): Promise<PlaudUser> {
      return withRetry(async (client) => {
        if (!(await client.has("get_current_user", signal))) {
          return { id: null, label: null, email: null, name: null };
        }
        return parseUser(await client.call("get_current_user", {}, signal));
      });
    },

    async listFiles(
      query: { dateFrom?: string; dateTo?: string; page?: number; pageSize?: number; cursor?: string } = {},
      signal?: AbortSignal,
    ): Promise<PlaudFileList> {
      const index = query.page ?? 1;
      const limit = query.pageSize ?? 20;
      page({ limit, cursor: String(index), start: query.dateFrom, end: query.dateTo });
      return withRetry(async (client) => {
        const args: Fields = {
          page: index,
          page_size: limit,
          ...(query.dateFrom ? { date_from: query.dateFrom } : {}),
          ...(query.dateTo ? { date_to: query.dateTo } : {}),
          ...(query.cursor ? { cursor: query.cursor } : {}),
        };
        const raw = await client.call("list_files", args, signal);
        const container = Array.isArray(raw) ? { files: raw } : object(raw);
        const rows = list(container.files ?? container.data ?? container.items ?? []);
        const files: PlaudFileSummary[] = rows.map(object).map((item) => {
          const id = field(item.id ?? item.file_id);
          const duration = plaudSeconds(item.duration);
          return {
            id,
            name: optionalText(item.name ?? item.title ?? item.filename, 200) ?? undefined,
            createdAt:
              typeof item.start_at === "string" || typeof item.start_at === "number"
                ? item.start_at
                : typeof item.created_at === "string" || typeof item.created_at === "number"
                  ? item.created_at
                  : undefined,
            durationSeconds: typeof duration === "number" && Number.isFinite(duration) ? duration : undefined,
          };
        });
        const nextCursor = optionalText(container.next_cursor ?? container.nextCursor, 4096) ?? undefined;
        const explicitHasMore =
          typeof container.has_more === "boolean"
            ? container.has_more
            : typeof container.hasMore === "boolean"
              ? container.hasMore
              : undefined;
        const hasMore = explicitHasMore ?? (Boolean(nextCursor) || files.length === limit);
        return {
          files,
          nextCursor,
          nextPage: !nextCursor && hasMore ? index + 1 : undefined,
          hasMore,
        };
      });
    },

    async getFile(fileId: string, signal?: AbortSignal): Promise<PlaudFileDetail> {
      pathId(fileId);
      return withRetry(async (client) => {
        const file = unwrapRecord(await client.call("get_file", { file_id: fileId }, signal));
        const returnedId = file.id ?? file.file_id ?? fileId;
        check(returnedId === fileId, "Mismatched Plaud file ID.");
        const title = field(file.name ?? file.title ?? file.filename ?? "Plaud recording", 200);
        const duration = plaudSeconds(file.duration);
        const createdAt =
          typeof file.start_at === "string" || typeof file.start_at === "number"
            ? file.start_at
            : typeof file.created_at === "string" || typeof file.created_at === "number"
              ? file.created_at
              : undefined;
        return {
          id: fileId,
          name: title,
          createdAt,
          durationSeconds: typeof duration === "number" && Number.isFinite(duration) ? duration : null,
          hasTranscript: hasTranscriptFlag(file),
          hasNote: hasNoteFlag(file),
          presignedAudioUrl: extractPresignedAudioUrl(file),
          contentType: optionalText(file.content_type ?? file.mime_type, 100),
          filename: optionalText(file.filename ?? file.file_name, 200),
        };
      });
    },

    async getTranscript(fileId: string, signal?: AbortSignal) {
      pathId(fileId);
      return withRetry(async (client) =>
        readPlaudTranscript((name, extra) => client.call(name, { file_id: fileId, ...extra }, signal)),
      );
    },

    async getNote(fileId: string, title: string, signal?: AbortSignal): Promise<Summary | null> {
      pathId(fileId);
      return withRetry(async (client) => {
        const raw = await client.call("get_note", { file_id: fileId }, signal);
        return minutes(title, plaudNoteText(raw));
      });
    },

    async close() {
      await session?.close().catch(() => undefined);
      session = null;
      activeToken = null;
    },
  };
}
