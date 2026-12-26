import { checkedPath, type Method, type ApiPath } from "../../shared/contracts/routes";
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
/** Where the server is. Empty for the web app, which the server itself delivers. The browser extension sets it. */
let server = "";
export const setServer = (origin: string) => {
  server = origin;
};
export const unreachable = () => new ApiError("Could not reach the server. Check your connection.", 0);
export async function call<M extends Method = "GET">(
  path: ApiPath<NoInfer<M>>,
  method: M = "GET" as M,
  body?: unknown,
  signal?: AbortSignal,
  headers?: Record<string, string>,
): Promise<Response> {
  checkedPath(method, path);
  const raw = body instanceof Blob;
  const res = await fetch(`${server}/api${path}`, {
    method,
    ...(path === "/ai-settings" || path === "/recorders" || path.startsWith("/recorders/")
      ? { redirect: "error" }
      : {}),
    credentials: server ? "include" : "same-origin",
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    // Also tells Cloudflare Access to answer an expired sign-in with 401 instead of a redirect fetch cannot follow.
    headers: {
      ...headers,
      "x-requested-with": "XMLHttpRequest",
      ...(body === undefined || raw ? {} : { "content-type": "application/json" }),
    },
    signal: signal ?? (method === "GET" ? AbortSignal.timeout(10_000) : undefined),
    // The page moves on before a delete is confirmed, so let it finish even if the tab is closed.
    keepalive: method === "DELETE",
  }).catch(() => {
    throw unreachable();
  });
  if (res.ok) return res;
  if (res.status === 401 && path !== "/login" && path !== "/session")
    window.dispatchEvent(new Event("signed-out"));
  const reply = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  if (res.status === 401 && !reply?.error) throw new ApiError("Your sign-in has expired.", 401);
  throw new ApiError(
    reply?.error ?? `The server replied with an error (${res.status}).`,
    res.status,
    reply?.code,
  );
}
/** Reading is safe to repeat, so a stalled connection gets a second try before anyone sees an error. */
export async function read<T>(path: ApiPath<"GET">, wait?: number): Promise<T> {
  const once = async () => {
    const res = await call(path, "GET", undefined, wait ? AbortSignal.timeout(wait) : undefined);
    return (await res.json().catch(() => {
      throw unreachable();
    })) as T;
  };
  return once().catch((e) => {
    if (e instanceof ApiError && e.status === 0) return once();
    throw e;
  });
}

export async function persist<T>(job: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await job();
    } catch (e) {
      const permanent = e instanceof ApiError && e.status >= 400 && e.status < 500;
      if (permanent || attempt === 4) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}
