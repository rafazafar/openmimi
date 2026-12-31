import type { PlaudRecordings, PlaudSelection } from "../../shared/recorders/connections";
import { pathId } from "../../shared/recorders/http";
import { check, field } from "../../shared/recorders/normalize";
import type { Fields } from "../../shared/recorders/ports";
import { PlaudMcpError } from "../../shared/recorders/providers/plaud/client";
import type { User } from "../auth";
import { changed, limited, stale } from "./body";
import { forProject, principal, type Source } from "./config";
import { asSource, type Row } from "./connections";
import { markNeedsReconnect, PlaudReconnectRequiredError } from "./plaud-oauth";
import {
  importSinglePlaudFile,
  plaudClient,
  plaudConnection,
  plaudOptions,
  type SyncDeps,
} from "./plaud-sync";
import { current, fileImports } from "./store";

async function account(env: Env, user: User, id: string, input: Fields) {
  const row = await plaudConnection(env, id, user.id);
  if (input.revision !== row.revision) throw stale();
  const { success } = await env.RECORDER_LIMIT.limit({ key: "plaud-library/" + user.id + "/" + id });
  if (!success) throw limited();
  return row;
}

async function withLibraryClient<T>(
  env: Env,
  row: Row,
  deps: SyncDeps,
  read: (client: ReturnType<typeof plaudClient>) => Promise<T>,
) {
  const client = plaudClient(env, row.id, row.user_id, deps);
  try {
    return await read(client);
  } catch (error) {
    if (error instanceof PlaudMcpError) {
      if (error.kind === "rate_limited") throw limited();
      if (error.kind === "unauthorized") {
        // The client already retried with a fresh token. Offer sign-in for this revision only.
        const expired = new PlaudReconnectRequiredError();
        await markNeedsReconnect(env, row, expired.message, (deps.now ?? Date.now)());
        throw expired;
      }
    }
    throw error;
  } finally {
    await client.close();
  }
}

/** List metadata only. The sync window and its checkpoint belong to the automatic importer. */
export async function listPlaudRecordings(
  env: Env,
  user: User,
  id: string,
  input: Fields,
  deps: SyncDeps = {},
  signal?: AbortSignal,
): Promise<PlaudRecordings> {
  const row = await account(env, user, id, input);
  const source = asSource(row);
  const { page, cursor } = input;
  check(typeof page === "number" && Number.isSafeInteger(page) && page > 0 && page < Number.MAX_SAFE_INTEGER);
  check(cursor === undefined || (typeof cursor === "string" && cursor.length > 0 && cursor.length <= 4096));
  return withLibraryClient(env, row, deps, async (client) => {
    const { files, hasMore, nextCursor, nextPage } = await client.listFiles(
      { page, pageSize: 20, cursor },
      signal,
    );
    check(files.length <= 100 && (!hasMore || !nextCursor || nextCursor !== cursor), "Invalid Plaud page.");
    const meetings = await fileImports(
      env.DB,
      user,
      source,
      files.map((f) => f.id),
    );
    // Discard the page if this account was replaced or disconnected during the request.
    await current(env, user, forProject(source, null));
    return {
      items: files.map((f) => ({ ...f, meeting: meetings.get(f.id) })),
      next: hasMore ? { page: nextPage ?? page, cursor: nextCursor } : undefined,
    };
  });
}

export async function preparePlaudImport(env: Env, user: User, id: string, input: Fields) {
  const source = asSource(await account(env, user, id, input));
  const fileId = field(input.fileId);
  pathId(fileId);
  const folderId = input.folderId === null ? null : field(input.folderId, 80);
  await current(env, user, forProject(source, folderId));
  return { source, selection: { fileId, folderId } };
}

export async function importPlaudRecording(
  env: Env,
  original: Source,
  jobId: string,
  selection: PlaudSelection,
  deps: SyncDeps = {},
) {
  const row = await plaudConnection(env, original.id, original.userId);
  if (row.ingest_revision !== original.ingestRevision) throw changed();
  const source = forProject(original, selection.folderId);
  const user = await principal(env, source);
  await current(env, user, source);
  return withLibraryClient(env, row, deps, (client) =>
    importSinglePlaudFile(env, source, user, jobId, client, selection.fileId, plaudOptions(row), deps),
  );
}
