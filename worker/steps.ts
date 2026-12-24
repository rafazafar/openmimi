export const RETRY = { retries: { limit: 3, delay: "15 seconds", backoff: "exponential" } } as const;
/** Workflows prefixes messages with the error class, which means nothing to the person reading them. */
export const reason = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(/^(\w*Error: )+/, "").slice(0, 600);
