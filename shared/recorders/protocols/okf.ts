import { isAlias, parseDocument, visit } from "yaml";
import { descriptor } from "../catalog";
import { check, field, JSON_LIMIT, minutes, object, recording } from "../normalize";
import type { FileSystemTransport } from "../ports";
import type { NormalizedAudio, RecorderAdapter } from "../types";

function metadata(yaml: string) {
  check(yaml.length <= 32768 && !/[\[{]{32}/.test(yaml), "Oversized frontmatter.");
  const doc = parseDocument(yaml, { schema: "core", uniqueKeys: true, resolveKnownTags: false });
  check(!doc.errors.length && !doc.warnings.length, "Invalid YAML.");
  visit(doc, (_, node, path) => {
    check(
      path.length <= 12 && !isAlias(node) && !(node && typeof node === "object" && "tag" in node && node.tag),
      "Unsupported YAML.",
    );
  });
  return object(doc.toJS({ maxAliasCount: 0 }) ?? {});
}

function seconds(value: string) {
  const numbers = value.split(":").map(Number);
  check(
    numbers.length >= 2 &&
      numbers.length <= 3 &&
      numbers.every((n, i) => Number.isFinite(n) && n >= 0 && (!i || n < 60)),
  );
  return numbers.reduce((s, n) => s * 60 + n);
}
function line(raw: string) {
  const match = /^\[([\d:.]+)(?:\s*[-–]\s*([\d:.]+))?\]\s*/.exec(raw);
  const text = raw.slice(match?.[0].length ?? 0).replace(/\*\*/g, ""),
    speaker = /^([^:：]{1,80})[:：]\s*/.exec(text);
  const start = match ? seconds(match[1]!) : undefined;
  return {
    start,
    end: match?.[2] ? seconds(match[2]) : start,
    text: text.slice(speaker?.[0].length ?? 0),
    speaker: speaker?.[1],
    name: speaker?.[1],
  };
}
export function parseOkf(raw: string, fallbackId?: string, audio?: NormalizedAudio) {
  const md = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"),
    front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(md);
  check(front && md.length <= JSON_LIMIT, "Missing OKF frontmatter.");
  const v = metadata(front[1]!);
  let heading = "",
    title = v.title;
  const segments = [],
    notes: string[] = [];
  for (const row of md
    .slice(front[0].length)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const h = /^(#+) (.*)/.exec(row);
    if (h) {
      if (h[1] === "#" && !title) title = h[2];
      heading = h[2]!.toLowerCase();
      if (/^(decisions|action items|tasks|決定事項|アクションアイテム)$/.test(heading)) notes.push(row);
    } else if (/^(transcript|文字起こし)$/.test(heading)) segments.push(line(row));
    else if (
      /^(summary|overview|decisions|action items|tasks|要約|決定事項|アクションアイテム)$/.test(heading)
    )
      notes.push(row);
  }
  const summary = minutes(field(title ?? "OneMira session", 200), notes.join("\n"));
  return recording(
    "onemira",
    "sessions",
    v.session_id ?? v.id ?? fallbackId,
    title,
    v.started_at ?? v.created_at ?? v.date,
    { segments, summary, duration: v.duration, language: v.language },
    audio,
  );
}
export function okf(files: FileSystemTransport): RecorderAdapter {
  const safe = (name: string) => /^[^/\\:\x00-\x1f]+\.md$/i.test(name);
  return {
    descriptor: descriptor("onemira-okf"),
    async list() {
      return {
        items: (await files.list()).filter(safe).map((externalId) => ({ kind: "sessions", externalId })),
      };
    },
    async read(ref, selection = {}) {
      const name = ref.externalId,
        names = await files.list();
      check(safe(name) && names.filter((n) => n === name).length === 1, "Invalid file selection.");
      const md = await files.open(name);
      check(md.size <= JSON_LIMIT);
      const matches = names.filter((n) => n.toLowerCase() === name.toLowerCase().replace(/\.md$/, ".wav"));
      check(matches.length <= 1, "Ambiguous audio file.");
      if (selection.audio && names.some((n) => /\.wav$/i.test(n)))
        check(matches.length === 1, "Choose the WAV matching this Markdown file.");
      let audio: NormalizedAudio | undefined;
      if (matches[0] && selection.audio) {
        const blob = await files.open(matches[0]),
          header = String.fromCharCode(...new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
        check(header.startsWith("RIFF") && header.slice(8) === "WAVE" && blob.size > 44, "Invalid WAV.");
        audio = { kind: "blob", filename: matches[0], contentType: "audio/wav", size: blob.size, blob };
      }
      return parseOkf(await md.text(), name, audio);
    },
  };
}
