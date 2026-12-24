export type Link = {
  kind: "youtube" | "tiktok" | "file";
  /** The address to read, without tracking. */ url: string;
  /** The video's own id, for an embedded player. */ video: string | null;
};

/** Understands a pasted link. null: not an address on the public web. */
export function readLink(text: string): Link | null {
  let u: URL;
  try {
    u = new URL(/^[a-z]+:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
  } catch {
    return null;
  }
  const host = u.hostname
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/^(www|m)\./, "");
  // Names only: a bare address or a name without a dot points inside somebody's network.
  if (
    !/^https?:$/.test(u.protocol) ||
    !host.includes(".") ||
    /^[\d.]+$/.test(host) ||
    host.includes(":") ||
    u.username ||
    u.port ||
    /\.(local|localhost|internal|intranet|private|corp|home|lan|arpa)$/.test(host)
  )
    return null;
  const youtube =
    host === "youtu.be"
      ? u.pathname.slice(1)
      : /^(music\.)?youtube(-nocookie)?\.com$/.test(host)
        ? (u.searchParams.get("v") ?? /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1])
        : null;
  if (youtube && /^[\w-]{11}$/.test(youtube))
    return { kind: "youtube", url: `https://www.youtube.com/watch?v=${youtube}`, video: youtube };
  if (/(^|\.)tiktok\.com$/.test(host))
    return {
      kind: "tiktok",
      url: `${u.origin}${u.pathname}`,
      video: /\/video\/(\d+)/.exec(u.pathname)?.[1] ?? null,
    };
  if (/(^|\.)dropbox\.com$/.test(host)) {
    u.searchParams.delete("dl");
    u.searchParams.set("dl", "1");
  }
  const drive =
    host === "drive.google.com"
      ? (/\/file\/d\/([\w-]+)/.exec(u.pathname)?.[1] ?? u.searchParams.get("id"))
      : null;
  if (drive)
    return {
      kind: "file",
      url: `https://drive.usercontent.google.com/download?id=${drive}&export=download&confirm=t`,
      video: null,
    };
  return { kind: "file", url: u.href, video: null };
}
/** A name for a record made from a link, until its minutes give it a better one. */
export function linkName(l: Link): string {
  if (l.kind === "youtube") return "YouTube video";
  if (l.kind === "tiktok") return "TikTok video";
  const u = new URL(l.url),
    last = u.pathname.split("/").filter(Boolean).at(-1) ?? "";
  try {
    return (/\.\w{2,4}$/.test(last) ? decodeURIComponent(last) : u.hostname).slice(0, 200);
  } catch {
    return u.hostname;
  }
}
