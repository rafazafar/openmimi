import * as v from "valibot";
import { isWritten } from "../languages";
import { parseSummary, type Summary } from "../minutes";
import { MAX_LINE } from "../notes";
import { text } from "./fields";

export const meetingEdit = {
  method: "PATCH",
  path: "/meetings/:id",
  input: v.object({
    title: v.optional(text("Title", 200)),
    folderId: v.optional(v.nullable(text("Folder", 80))),
  }),
  output: v.void(),
} as const;
export const segmentEdit = {
  method: "PATCH",
  path: "/meetings/:id/segments/:idx",
  input: v.object({ text: v.optional(text("Text", MAX_LINE)), speaker: v.optional(text("Speaker", 80)) }),
  output: v.void(),
} as const;
export const speakerEdit = {
  method: "PUT",
  path: "/meetings/:id/speakers/:speaker",
  input: v.object({ name: text("Name", 80), personId: v.optional(v.nullable(text("Person", 80))) }),
  output: v.void(),
} as const;
const invalid = "These are not valid minutes.";
export const minutesEdit = {
  method: "PUT",
  path: "/meetings/:id/summary",
  input: v.object({
    summary: v.pipe(
      v.custom<Summary>((value) => typeof value === "object" && value !== null, invalid),
      v.transform((value) => parseSummary(value)),
      v.check((value) => value !== null, invalid),
      v.transform((value) => value!),
    ),
    rev: v.pipe(v.number(invalid), v.integer(invalid)),
    language: v.optional(
      v.nullable(
        v.pipe(
          v.string("Unknown language."),
          v.check((value) => isWritten(value), "Unknown language."),
        ),
      ),
    ),
  }),
  output: v.object({ rev: v.pipe(v.number(), v.integer()) }),
} as const;

export type MeetingEdit = v.InferOutput<typeof meetingEdit.input>;
export type SegmentEdit = v.InferOutput<typeof segmentEdit.input>;
export type MinutesEdit = v.InferOutput<typeof minutesEdit.input>;
