import type { Session } from "../shared/types";
import { api, ApiError, setServer } from "../src/api";

const KEY = "openmimi-server";
/** The OpenMimi this browser sends recordings to. Every page of the extension shares this. */
export const savedServer = () => localStorage.getItem(KEY);
export const saveServer = (origin: string) => localStorage.setItem(KEY, origin);

/** Reads an address the way people type or paste it. null: this cannot be one. */
export function readAddress(typed: string): string | null {
  const text = typed.trim(), full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : /^localhost(:|\/|$)/i.test(text) ? `http://${text}` : `https://${text}`;
  if (!URL.canParse(full)) return null;
  const url = new URL(full);
  if (url.username || url.password) return null;
  const local = url.hostname === "localhost";
  return (url.protocol === "https:" && (local || url.hostname.includes("."))) || (url.protocol === "http:" && local) ? url.origin : null;
}
/** Chrome gives access to a host, whatever the port. */
const pattern = (origin: string) => { const u = new URL(origin); return `${u.protocol}//${u.hostname}/*`; };
export const mayReach = (origin: string) => chrome.permissions.contains({ origins: [pattern(origin)] });
export const askToReach = (origin: string) => chrome.permissions.request({ origins: [pattern(origin)] });
export const giveUp = (origin: string) => chrome.permissions.remove({ origins: [pattern(origin)] }).catch(() => false);

export type Found = { is: "ready"; session: Session } | { is: "signed-out" } | { is: "something else" };
/** What answers at an address. Throws when nothing does. */
export async function look(origin: string): Promise<Found> {
  setServer(origin);
  try {
    const s = await api.session() as Partial<Session> | null;
    if (typeof s?.signedIn !== "boolean" || !Array.isArray(s.missing)) return { is: "something else" };
    return s.signedIn ? { is: "ready", session: s as Session } : { is: "signed-out" };
  } catch (e) {
    // Cloudflare Access answers for the server when nobody is signed in.
    if (e instanceof ApiError && e.status === 401) return { is: "signed-out" };
    if (e instanceof ApiError && e.status >= 400) return { is: "something else" };
    throw e;
  }
}
