import { isWritten } from "../languages";
import { type Block, parseSummary, type Summary } from "../minutes";
import { MAX_LINE } from "../notes";
import { isLanguage, type Segment } from "../meetings";
import { MAX_SIZE } from "../uploads";
import type { Fields } from "./ports";
import {
  type AudioManifest,
  type Manifest,
  type NormalizedAudio,
  type NormalizedRecording,
  type Provider,
  PROVIDERS,
} from "./types";

export const JSON_LIMIT = 4 * 1024 ** 2,
  VALUE_LIMIT = 1024 ** 2;
export class InvalidRecording extends Error {}
export function check(condition: unknown, message = "Invalid recording."): asserts condition {
  if (!condition) throw new InvalidRecording(message);
}
export function object(value: unknown): Fields {
  check(value && typeof value === "object" && !Array.isArray(value), "Expected an object.");
  return value as Fields;
}
export function list(value: unknown): unknown[] {
  check(Array.isArray(value), "Expected a list.");
  return value;
}
export function field(value: unknown, max = 256, name = "ID") {
  check(typeof value === "string" && value.trim() && value.length <= max, `Invalid ${name}.`);
  return value.trim();
}
export const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
export function audioManifest(value: unknown): AudioManifest {
  const a = object(value),
    filename = field(a.filename, 300, "filename"),
    contentType = field(a.contentType, 80, "media type");
  check(
    Object.keys(a).every((k) => ["filename", "contentType", "size"].includes(k)) &&
      !/[/\\\x00-\x1f]/.test(filename),
    "Invalid audio manifest.",
  );
  check(/^audio\/(mpeg|wav|ogg|mp4|webm|flac|aac)$/.test(contentType), "Unsupported audio type.");
  check(
    typeof a.size === "number" && Number.isInteger(a.size) && a.size > 0 && a.size <= MAX_SIZE,
    "Invalid audio size.",
  );
  return { filename, contentType, size: a.size };
}

export function normalizeRecording(input: unknown, now = Date.now()): Manifest {
  return normalize(input, now, false);
}
function normalize(input: unknown, now: number, hasAudio: boolean): Manifest {
  const b = object(input);
  check(bytes(b) <= JSON_LIMIT, "Recording metadata too large.");
  check(
    PROVIDERS.some((p) => p === b.provider),
    "Invalid provider.",
  );
  const provider = b.provider as Provider,
    kind = field(b.kind, 48, "kind"),
    externalId = field(b.externalId);
  const title = field(b.title ?? `${provider} recording`, 200, "title"),
    createdAt = b.createdAt ?? now,
    language = b.language ?? "auto";
  check(
    typeof createdAt === "number" && Number.isInteger(createdAt) && createdAt > 0 && createdAt <= now,
    "Invalid recording date.",
  );
  check(isLanguage(language), "Invalid language.");
  const lines = list(b.segments ?? []),
    names = new Map(Object.entries(object(b.speakers ?? {})));
  check(lines.length <= 20000, "Too many lines.");
  for (const [id, name] of names) {
    field(id, 80, "speaker");
    field(name, 80, "name");
  }
  const speakers: Record<string, string> = {},
    ids = new Map<string, string>();
  let timed = b.timed !== false;
  check(b.timed === undefined || typeof b.timed === "boolean", "Invalid timing.");
  const segments = lines.map((raw, idx): Segment => {
    const l = object(raw),
      untimed = l.start == null && l.end == null;
    const start = untimed ? 0 : l.start,
      end = untimed ? 0 : l.end;
    if (untimed) timed = false;
    check(
      typeof start === "number" &&
        typeof end === "number" &&
        Number.isFinite(end) &&
        start >= 0 &&
        end >= start,
      "Invalid line timing.",
    );
    const speaker = field(l.speaker ?? "unknown", 80, "speaker");
    if (l.name != null) names.set(speaker, field(l.name, 80, "name"));
    return { idx, start, end, speaker, text: field(l.text, MAX_LINE, "line") };
  });
  if (timed) segments.sort((a, b) => a.start - b.start);
  for (const line of segments) {
    const id = line.speaker,
      key = ids.get(id) ?? `speaker_${ids.size}`;
    ids.set(id, key);
    line.speaker = key;
    if (names.has(id)) speakers[key] = field(names.get(id), 80, "name");
  }
  const remap = new Map(segments.map((l, i) => [l.idx, i]));
  const summary = b.summary == null ? null : parseSummary(b.summary);
  check(
    b.summary == null || summary?.sections.some((s) => s.blocks.some((x) => x.text.trim())),
    "Invalid minutes.",
  );
  if (summary)
    for (const section of summary.sections)
      for (const block of section.blocks) {
        if (block.segment !== null) block.segment = remap.get(block.segment) ?? null;
      }
  check(
    bytes(summary) <= VALUE_LIMIT && bytes(speakers) <= VALUE_LIMIT,
    "Minutes or speaker list too large.",
  );
  check(b.summaryLanguage == null || isWritten(b.summaryLanguage), "Invalid minutes language.");
  let translation: Manifest["translation"];
  if (b.translation != null) {
    const t = object(b.translation),
      values = list(t.lines);
    check(
      isWritten(t.language) &&
        values.length === lines.length &&
        values.every((v) => typeof v === "string" && v.length <= MAX_LINE),
      "Invalid translation.",
    );
    translation = { language: t.language, lines: segments.map((l) => String(values[l.idx])) };
  }
  segments.forEach((l, i) => {
    l.idx = i;
  });
  check(
    b.duration == null || (typeof b.duration === "number" && Number.isFinite(b.duration) && b.duration >= 0),
    "Invalid duration.",
  );
  const duration = b.duration || segments.reduce((end, s) => Math.max(end, s.end), 0) || null;
  const audio = b.audio == null ? undefined : audioManifest(b.audio);
  check(segments.length || summary || audio || hasAudio, "No material to import.");
  const result = {
    provider,
    kind,
    externalId,
    title,
    createdAt,
    language,
    segments,
    speakers,
    summary,
    timed,
    duration,
    translation,
    audio,
    summaryLanguage: b.summaryLanguage ?? undefined,
    revision: b.revision == null ? undefined : field(b.revision),
  };
  check(bytes(result) <= JSON_LIMIT, "Recording metadata too large.");
  return result;
}

export function minutes(
  title: string,
  markdown: unknown,
  bullets?: unknown,
  actions?: unknown,
): Summary | null {
  const blocks: Block[] = [],
    sections = [{ heading: "", blocks }];
  if (markdown != null) {
    check(typeof markdown === "string", "Invalid summary text.");
    for (const line of markdown
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)) {
      check(sections.length <= 200 && sections.at(-1)!.blocks.length <= 500, "Minutes too large.");
      if (/^#+ /.test(line)) {
        sections.push({ heading: line.replace(/^#+ /, ""), blocks: [] });
        continue;
      }
      const todo = /^[-*] \[([ xX])\] (.+)/.exec(line);
      sections
        .at(-1)!
        .blocks.push(
          todo
            ? { kind: "todo", text: todo[2]!, done: todo[1] !== " ", segment: null }
            : {
                kind: /^[-*] /.test(line) ? "bullet" : "text",
                text: line.replace(/^[-*] /, ""),
                segment: null,
              },
        );
    }
  }
  const seen = new Set(sections.flatMap((s) => s.blocks.map((b) => b.kind + "/" + b.text)));
  for (const [items, kind] of [
    [bullets, "bullet"],
    [actions, "todo"],
  ] as const)
    for (const item of list(items ?? [])) {
      const v = typeof item === "string" ? { text: item } : object(item);
      const text = field(v.text ?? v.description ?? v.decision ?? v.title ?? v.action, 5000, "summary block");
      if (!seen.has(kind + "/" + text))
        sections
          .at(-1)!
          .blocks.push({
            kind,
            text,
            segment: null,
            done:
              v.completed === true || v.done === true || v.isCompleted === true || v.is_completed === true,
          });
      seen.add(kind + "/" + text);
    }
  return seen.size ? { title, sections } : null;
}

/** Provider envelopes can contain plain paragraphs or timed lines. Bridge payloads use normalizeRecording directly. */
export function transcript(input: unknown) {
  const lines = typeof input === "string" ? input.split(/\r?\n/).filter((s) => s.trim()) : list(input ?? []);
  check(lines.length <= 20000, "Too many lines.");
  return lines.map((line) => {
    if (typeof line === "string") return { text: line };
    const l = object(line),
      speaker = l.speakerId ?? l.speaker_id ?? l.speaker ?? (l.is_user ? "self" : "unknown");
    check(typeof speaker === "string" || typeof speaker === "number", "Invalid speaker.");
    return {
      text: l.text ?? l.content,
      speaker: String(speaker),
      name: l.speaker_name ?? l.speakerName ?? (l.is_user ? "Me" : undefined),
      start: l.start ?? l.start_time,
      end: l.end ?? l.end_time,
    };
  });
}
export function recording(
  provider: Provider,
  kind: string,
  id: unknown,
  title: unknown,
  date: unknown,
  data: Fields,
  audio?: NormalizedAudio,
): NormalizedRecording {
  if (typeof date === "string") {
    const day = date.slice(0, 10);
    check(
      /^\d{4}-\d\d-\d\d$/.test(day) &&
        Number.isFinite(Date.parse(day)) &&
        new Date(day).toISOString().startsWith(day),
      "Invalid recording date.",
    );
  }
  const createdAt = typeof date === "string" ? Date.parse(date) : date;
  const { audio: _, ...result } = normalize(
    {
      ...data,
      provider,
      kind,
      externalId: id,
      title: title || undefined,
      createdAt,
      language: isLanguage(data.language)
        ? data.language
        : data.language === "English"
          ? "en"
          : data.language === "Japanese"
            ? "ja"
            : "auto",
    },
    Date.now(),
    !!audio,
  );
  return { ...result, audio };
}
