import { manifests } from "../../shared/recorders/catalog";
import { type Context, Hono } from "hono";
import { localPaths } from "../../shared/recorders/connections";
import { check, field, normalizeRecording, object } from "../../shared/recorders/normalize";
import type { Fields } from "../../shared/recorders/ports";
import { PART_SIZE } from "../../shared/uploads";
import { type App, bad } from "../http";
import { attach } from "./attach";
import { body, changed, recorderError } from "./body";
import { authenticate } from "./bridge";
import type { Source } from "./config";
import { finish, openClaim, reserve } from "./import";

export const uploads = new Hono<App>().basePath("/recorders");
uploads.onError(recorderError);

const proof = (c: Context<App>) => {
  const value = c.req.header("X-Recorder-Claim");
  if (!value) throw bad("Missing recorder claim.", 401);
  return value;
};
// Keep one source and one duplicate check when the user assigns several projects.
// The selected destination must pass the edit, claim and manifest checks on every part.
function uploadSource(c: Context<App>): Source {
  const source = c.var.recorderSource!;
  const project = c.req.query("project");
  if (project === undefined) return source;
  if (!manifests[source.provider].bluetoothFiles || !source.ingestRevision || source.bridgeHash)
    throw bad("This recorder has a fixed destination.", 403);
  return {
    ...source,
    configuredFolderId: source.folderId ?? null,
    folderId: project === "" ? undefined : field(project, 80),
  };
}
function manifest(s: Source, b: Fields) {
  const paths = localPaths(s.paths, s.local);
  if (!paths.length) throw bad("Local imports disabled.", 403);
  const raw = object(b.recording ?? b);
  check(
    ["owner", "ownerId", "userId", "meetingId", "sourceId", "url", "sourceUrl", "folderId"].every(
      (k) => !(k in raw) && !(k in b),
    ),
    "Unexpected import field.",
  );
  check(raw.provider === undefined || raw.provider === s.provider);
  if (raw.audio && !paths.some((p) => p.capabilities.audio)) throw bad("Local audio disabled.", 403);
  check(!raw.audio || raw.createdAt != null, "An audio manifest needs a stable creation time.");
  const m = normalizeRecording({ ...raw, provider: s.provider });
  const policy = manifests[s.provider];
  if (policy.hashedAudio)
    check(
      m.audio &&
        policy.hashedAudio.types.includes(m.audio.contentType) &&
        (policy.hashedAudio.maxBytes === undefined || m.audio.size <= policy.hashedAudio.maxBytes) &&
        /^[0-9a-f]{64}$/.test(m.externalId) &&
        !m.translation &&
        !b.attach,
    );
  // Only accept collections the configured local adapter produces.
  const kind = policy.localKind;
  check(m.kind === kind, "Unexpected recording kind.");
  check(!m.segments.length || paths.some((p) => p.capabilities.transcript), "Local transcripts disabled.");
  check(!m.summary || paths.some((p) => p.capabilities.summary), "Local minutes disabled.");
  return m;
}

uploads.post("/:source/import", authenticate, async (c) => {
  const s = uploadSource(c),
    b = await body(c.req.raw);
  // A bridge token is revoked on a folder change. Legacy env callers may
  // omit the destination, but signed-in connections must bind it explicitly.
  if (
    (b.expectedFolderId !== undefined || (s.ingestRevision !== undefined && !s.bridgeHash)) &&
    b.expectedFolderId !== (s.folderId ?? null)
  )
    throw changed();
  const m = manifest(s, b);
  const result = await (b.attach === true ? attach : reserve)(
    c.env,
    c.var.user,
    s,
    m,
    b.attempt == null ? crypto.randomUUID() : field(b.attempt),
    { origin: new URL(c.req.url).origin },
  );
  return c.json(
    result,
    result.status === "created" || result.claim ? 201 : result.status === "pending" ? 202 : 200,
  );
});
uploads.put("/:source/uploads/:id/parts/:n", authenticate, async (c) => {
  const { id, n } = c.req.param(),
    part = Number(n),
    length = Number(c.req.header("content-length"));
  const s = uploadSource(c);
  if (!localPaths(s.paths, s.local).some((p) => p.capabilities.audio))
    throw bad("Local audio disabled.", 403);
  const { upload, size } = await openClaim(c.env, c.var.user, s, id, proof(c));
  if (
    !Number.isInteger(part) ||
    part < 1 ||
    !c.req.raw.body ||
    length <= 0 ||
    length !== Math.min(PART_SIZE, size - (part - 1) * PART_SIZE)
  )
    throw bad("Invalid upload part.");
  return c.json(await upload.uploadPart(part, c.req.raw.body));
});
uploads.post("/:source/uploads/:id/finish", authenticate, async (c) => {
  const s = uploadSource(c),
    b = await body(c.req.raw),
    m = manifest(s, b);
  const result = await finish(
    c.env,
    c.var.user,
    s,
    c.req.param("id"),
    proof(c),
    m,
    b.parts,
    new URL(c.req.url).origin,
  );
  return c.json(result, result.status === "enriched" || m.summary || m.segments.length ? 200 : 202);
});
