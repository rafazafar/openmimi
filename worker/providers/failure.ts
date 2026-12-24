import { NonRetryableError } from "cloudflare:workflows";

/** Workers AI codes for a spent daily allowance. The documentation says 3036, the service sends 4006. */
const NO_ALLOWANCE = new Set([3036, 4006]);

/** Turns a failed provider reply into an error a person can act on. Only rate limits and outages are worth retrying. */
export async function failure(provider: string, res: Response): Promise<Error> {
  const body = (await res.text()).slice(0, 2000);
  let detail = body.slice(0, 500);
  try {
    const j = JSON.parse(body) as {
      detail?: { message?: string } | string;
      error?: { message?: string };
      description?: string;
      internalCode?: number;
    };
    if (j.internalCode && NO_ALLOWANCE.has(j.internalCode))
      return new NonRetryableError(
        "Today's free Cloudflare Workers AI allowance is used up. Try again after 00:00 UTC, or upgrade to the Workers Paid plan.",
      );
    detail =
      j.error?.message ??
      j.description ??
      (typeof j.detail === "string" ? j.detail : j.detail?.message) ??
      detail;
  } catch {
    /* not JSON: show the text as it is */
  }
  const message = `${provider} returned ${res.status}: ${detail}`;
  return res.status === 429 || res.status === 408 || res.status >= 500
    ? new Error(message)
    : new NonRetryableError(message);
}
