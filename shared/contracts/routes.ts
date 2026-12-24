// Paths are relative to /api. The route test checks every mounted Worker endpoint.
export const routes = {
  DELETE: [
    "/bookmarks/:id",
    "/calendar/:provider",
    "/chats/:id",
    "/folders/:id",
    "/folders/:id/star",
    "/me/picture",
    "/meetings/:id",
    "/meetings/:id/attachments/:item",
    "/meetings/:id/bookmarks/:item",
    "/meetings/:id/comments/:item",
    "/meetings/:id/highlights/:item",
    "/meetings/:id/public",
    "/meetings/:id/star",
    "/meetings/:id/translations/:language",
    "/recorders/connections/:id",
    "/recorders/connections/:id/bridge-token",
    "/rules/:id",
    "/templates/:id",
    "/trash/:id",
    "/vocabulary/:id",
    "/workspace/logo",
  ],
  GET: [
    "/analytics",
    "/bookmarks",
    "/calendar",
    "/calendar/:provider/calendars",
    "/calendar/:provider/callback",
    "/chats",
    "/chats/:id",
    "/events",
    "/folders",
    "/folders/:id/sharing",
    "/meetings",
    "/meetings/:id",
    "/meetings/:id/attachments/:item",
    "/meetings/:id/audio",
    "/meetings/:id/public",
    "/meetings/:id/sharing",
    "/meetings/:id/translations/:language",
    "/members",
    "/people",
    "/people/:id/picture",
    "/projects/:id",
    "/recorders",
    "/recorders/jobs/:id",
    "/resources",
    "/rules",
    "/session",
    "/templates",
    "/usage",
    "/vocabulary",
    "/workspace/logo",
  ],
  PATCH: [
    "/folders/:id",
    "/folders/:id/sharing",
    "/me",
    "/meetings/:id",
    "/meetings/:id/bookmarks/:item",
    "/meetings/:id/comments/:item",
    "/meetings/:id/highlights/:item",
    "/meetings/:id/segments/:idx",
    "/meetings/:id/sharing",
    "/recorders/connections/:id",
    "/rules/:id",
    "/workspace",
  ],
  POST: [
    "/ask",
    "/bookmarks",
    "/calendar/:provider/connect",
    "/folders",
    "/hooks/recorders/omi",
    "/hooks/recorders/omi/:source",
    "/hooks/recorders/omi/:source/audio",
    "/hooks/recorders/omi/:source/day",
    "/hooks/recorders/omi/:source/memory",
    "/hooks/recorders/omi/:source/transcript",
    "/hooks/recorders/pocket",
    "/hooks/recorders/pocket/:source",
    "/links",
    "/live",
    "/login",
    "/logout",
    "/meetings",
    "/meetings/:id/attachments",
    "/meetings/:id/bookmarks",
    "/meetings/:id/comments",
    "/meetings/:id/complete",
    "/meetings/:id/exports",
    "/meetings/:id/highlights",
    "/meetings/:id/import",
    "/meetings/:id/insights",
    "/meetings/:id/merge",
    "/meetings/:id/summarize",
    "/meetings/:id/transcribe",
    "/meetings/:id/translations/:language",
    "/recorders/:source/import",
    "/recorders/:source/list",
    "/recorders/:source/live/:capture/finish",
    "/recorders/:source/live/start",
    "/recorders/:source/pull",
    "/recorders/:source/sync",
    "/recorders/:source/uploads/:id/finish",
    "/recorders/connections",
    "/recorders/connections/:id/bridge-token",
    "/recorders/connections/:id/rotate-webhook",
    "/recorders/connections/:id/test",
    "/recorders/hooks/omi/:source/audio",
    "/recorders/hooks/omi/:source/day",
    "/recorders/hooks/omi/:source/memory",
    "/recorders/hooks/omi/:source/transcript",
    "/recorders/hooks/pocket/:source",
    "/resources/transfer",
    "/rules",
    "/rules/count",
    "/templates",
    "/trash/:id/restore",
    "/vocabulary",
  ],
  PUT: [
    "/bookmarks/:id",
    "/calendar/:provider/calendars",
    "/folders/:id/sharing/:person",
    "/folders/:id/star",
    "/me/picture",
    "/meetings/:id/lines",
    "/meetings/:id/parts/:n",
    "/meetings/:id/public",
    "/meetings/:id/sharing/:person",
    "/meetings/:id/speakers/:speaker",
    "/meetings/:id/star",
    "/meetings/:id/summary",
    "/members/:id/role",
    "/projects/:id",
    "/recorders/:source/uploads/:id/parts/:n",
    "/templates/:id",
    "/vocabulary/:id",
    "/workspace/logo",
  ],
} as const;
export type Method = keyof typeof routes;
type Expand<P extends string> = P extends `${infer Head}:${string}/${infer Tail}`
  ? `${Head}${string}/${Expand<Tail>}`
  : P extends `${infer Head}:${string}`
    ? `${Head}${string}`
    : P;
export type ApiPath<M extends Method> = `${Expand<(typeof routes)[M][number]>}${"" | `?${string}`}`;

/** Template types cannot detect extra slashes inside an interpolated parameter. */
export function checkedPath<M extends Method>(method: M, path: string): ApiPath<M> {
  const parts = path.split("?", 1)[0]!.split("/");
  if (
    !routes[method].some((pattern) => {
      const expected = pattern.split("/");
      return (
        parts.length === expected.length &&
        expected.every((value, i) =>
          value.startsWith(":")
            ? !!parts[i] && !/^(\.|%2e){1,2}$/i.test(parts[i]!) && !/[#\\]/.test(parts[i]!)
            : value === parts[i],
        )
      );
    })
  )
    throw new Error(`Unknown ${method} endpoint`);
  return path as ApiPath<M>;
}
