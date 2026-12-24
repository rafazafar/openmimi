import { descriptor } from "../../catalog";
import { mcp } from "../../mcp";
import { check, field, list, minutes, object, recording, transcript } from "../../normalize";
import type { McpTransport } from "../../ports";
import type { RecorderAdapter } from "../../types";

export type EssentialTools = {
  list: string;
  detail: string;
  transcript?: string;
  summary?: string;
  tasks?: string;
  idArg?: string;
  cursorArg?: string;
  itemsField?: string;
  idField?: string;
  transcriptField?: string;
  summaryField?: string;
};
export const essentialTools = (tools: EssentialTools) =>
  [tools.list, tools.detail, tools.transcript, tools.summary, tools.tasks].filter((v): v is string => !!v);
export function essential(port: McpTransport, tools: EssentialTools): RecorderAdapter {
  check(
    tools.list &&
      tools.detail &&
      Object.values(tools).every(
        (v) =>
          typeof v === "string" &&
          /^[\w.-]{1,100}$/.test(v) &&
          !["__proto__", "constructor", "prototype"].includes(v),
      ),
    "Invalid Essential mapping.",
  );
  const client = mcp(port, essentialTools(tools), { requireReadOnly: true });
  const id = tools.idField ?? "id";
  return {
    descriptor: descriptor("essential-mcp"),
    close: client.close,
    async list(q, signal) {
      const row = object(
        await client.call(tools.list, q.cursor ? { [tools.cursorArg ?? "cursor"]: q.cursor } : {}, signal),
      );
      const items = list(row[tools.itemsField ?? "items"])
        .map(object)
        .map((x) => ({ kind: "notes", externalId: field(x[id]) }));
      return { items, next: row.nextCursor ? field(row.nextCursor, 2048) : undefined };
    },
    async read(ref, selection = {}, signal) {
      const call = (name: string) => client.call(name, { [tools.idArg ?? "id"]: ref.externalId }, signal);
      const row = object(await call(tools.detail)),
        title = field(row.title ?? "Essential note", 200);
      check(row[id] === ref.externalId);
      async function part(name: string | undefined, key: string) {
        const v = name ? await call(name) : row;
        return typeof v === "string" || Array.isArray(v) ? v : object(v)[key];
      }
      const segments =
        selection.transcript === false
          ? []
          : transcript(await part(tools.transcript, tools.transcriptField ?? "transcript"));
      const summary =
        selection.summary === false
          ? null
          : minutes(
              title,
              await part(tools.summary, tools.summaryField ?? "summary"),
              [],
              await part(tools.tasks, "tasks"),
            );
      if (!summary && !segments.length) return null;
      return recording("essential", "notes", row[id], title, row.created_at ?? row.createdAt, {
        segments,
        summary,
        language: row.language,
      });
    },
  };
}
