import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { type User, whoIs } from "./auth";

export type App = {
  Bindings: Env;
  Variables: { user: User; recorderSource?: import("./recorders/config").Source };
};
export const bad = (message: string, status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502 | 503 = 400) =>
  new HTTPException(status, { message });

export const signedIn: MiddlewareHandler<App> = async (c, next) => {
  const user = await whoIs(c);
  if (!user) throw bad("Sign in first.", 401);
  c.set("user", user);
  await next();
};

/** For routes that change something for the whole workspace. */
export const adminOnly: MiddlewareHandler<App> = async (c, next) => {
  if (!c.var.user.admin) throw bad("Only an admin can change this.", 403);
  await next();
};

/** For what admins may see of others. Without a first admin everyone counts as one, and then nobody may. */
export const firstAdminSet: MiddlewareHandler<App> = async (c, next) => {
  if (c.var.user.personal && !c.env.ADMIN_EMAIL) throw bad("Set ADMIN_EMAIL on the server first.", 503);
  await next();
};

export async function json(c: { req: { json(): Promise<unknown> } }): Promise<Record<string, unknown>> {
  const v: unknown = await c.req.json().catch(() => null);
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw bad("Expected a JSON object.");
  return v as Record<string, unknown>;
}
export function text(v: unknown, field: string, max: number): string {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    throw bad(`${field} must be 1 to ${max} characters.`);
  return v.trim();
}
export function changedOne(r: D1Result) {
  if (r.meta.changes === 0) throw bad("Not found.", 404);
}

const PICTURES = ["image/png", "image/jpeg", "image/webp"];
/** Stores a picture sent as the request body. Only formats that cannot carry a script are accepted. */
export async function storePicture(c: Context<App>, key: string) {
  const type = c.req.header("content-type") ?? "",
    length = Number(c.req.header("content-length"));
  if (!PICTURES.includes(type)) throw bad("Choose a PNG, JPEG or WebP picture.");
  if (!(length > 0 && length <= 2 * 1024 * 1024)) throw bad("Pictures can be at most 2 MB.", 413);
  await c.env.FILES.put(key, await c.req.arrayBuffer(), { httpMetadata: { contentType: type } });
}
export async function sendPicture(c: Context<App>, key: string) {
  const o = await c.env.FILES.get(key);
  if (!o) throw bad("Not found.", 404);
  // The address changes with every upload, so the picture itself never does.
  return new Response(o.body, {
    headers: {
      "content-type": o.httpMetadata?.contentType ?? "image/png",
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
/** The part of a content-disposition header that names the file, in any script. */
export const fileName = (name: string) =>
  `filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16)}`)}`;
/** A recording, or the part of it a player asks for. */
export async function sendRecording(env: Env, key: string, asked: Headers) {
  const stored = await env.FILES.head(key),
    wants = asked.get("range");
  if (!stored) throw bad("The recording is not in storage.", 404);
  const from = /^bytes=(\d+)-/.exec(wants ?? "")?.[1];
  if (from && Number(from) >= stored.size)
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${stored.size}` } });
  const object = await env.FILES.get(key, { range: asked });
  if (!object) throw bad("The recording is not in storage.", 404);
  const headers = new Headers({
    "accept-ranges": "bytes",
    etag: object.httpEtag,
    "cache-control": "private, max-age=3600",
    "x-content-type-options": "nosniff",
  });
  object.writeHttpMetadata(headers);
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (!wants || !range) {
    headers.set("content-length", String(object.size));
    return new Response(object.body, { headers });
  }
  const offset = range.offset ?? object.size - (range.suffix ?? object.size),
    length = range.length ?? object.size - offset;
  headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
  headers.set("content-length", String(length));
  return new Response(object.body, { status: 206, headers });
}
