/** Reads an address the way people type or paste it. null: this cannot be one. */
export function readAddress(typed: string): string | null {
  const text = typed.trim(),
    full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text)
      ? text
      : /^localhost(:|\/|$)/i.test(text)
        ? `http://${text}`
        : `https://${text}`;
  if (!URL.canParse(full)) return null;
  const url = new URL(full);
  if (url.username || url.password) return null;
  const local = url.hostname === "localhost";
  return (url.protocol === "https:" && (local || url.hostname.includes("."))) ||
    (url.protocol === "http:" && local)
    ? url.origin
    : null;
}
/** What Chrome is asked for. It gives access to a host, whatever the port, so two addresses can share one. */
export const accessTo = (origin: string) => {
  const u = new URL(origin);
  return `${u.protocol}//${u.hostname}/*`;
};
