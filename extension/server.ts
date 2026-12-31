import type { Session } from "../shared/accounts";
import { sessionSpeech } from "../shared/speech";
import { accessTo } from "./address";

const KEY = "openmimi-server";
/** The OpenMimi this browser sends recordings to. Every page of the extension shares this. */
export const savedServer = () => localStorage.getItem(KEY);
export const saveServer = (origin: string) => localStorage.setItem(KEY, origin);

export const mayReach = (origin: string) => chrome.permissions.contains({ origins: [accessTo(origin)] });
export const askToReach = (origin: string) => chrome.permissions.request({ origins: [accessTo(origin)] });
/** Gives back access to an address, unless the one that stays in use needs the same. */
export async function giveUp(origin: string | null, stays: string | null) {
  if (origin && (!stays || accessTo(origin) !== accessTo(stays)))
    await chrome.permissions.remove({ origins: [accessTo(origin)] }).catch(() => false);
}

export type Found =
  { is: "ready"; live: boolean; videoLinks: boolean } | { is: "signed-out" } | { is: "something else" };
/** What answers at an address. Throws when nothing does. */
export async function look(origin: string): Promise<Found> {
  const res = await fetch(`${origin}/api/session`, {
    credentials: "include",
    headers: { "x-requested-with": "XMLHttpRequest" },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new Error("Could not reach the server. Check your connection.");
  });
  // Cloudflare Access answers for the server when nobody is signed in.
  if (res.status === 401) return { is: "signed-out" };
  const s = (await res.json().catch(() => null)) as Partial<Session> | null;
  if (!res.ok || typeof s?.signedIn !== "boolean" || !Array.isArray(s.missing))
    return { is: "something else" };
  if (!s.signedIn) return { is: "signed-out" };
  const { live, videoLinks } = sessionSpeech(s);
  return { is: "ready", live, videoLinks };
}
