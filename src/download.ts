import type { ExportFormat } from "../shared/transcript";

/** Prevent a spreadsheet from interpreting a record name as a formula. */
const cell = (raw: boolean) => (x: string | number) => {
  const s = !raw && typeof x === "string" && /^[=+\-@\t\r]/.test(x) ? `'${x}` : String(x);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
/** The byte order mark identifies UTF-8. Use `raw` for lists to import again. */
export const saveTable = (name: string, rows: (string | number)[][], raw = false) =>
  save(name, "csv", `\ufeff${rows.map((r) => r.map(cell(raw)).join(",")).join("\r\n")}\r\n`);
export const save = (name: string, format: ExportFormat | "csv", text: string) => {
  const a = document.createElement("a"),
    url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.href = url;
  a.download = `${name.replace(/[/\\:*?"<>|]/g, "-")}.${format}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
