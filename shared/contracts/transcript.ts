import * as v from "valibot";
import { MAX_LINE } from "../notes";

const integer = v.pipe(v.number(), v.integer());
const change = v.object({
  idx: integer,
  was: v.string(),
  text: v.pipe(
    v.string(),
    v.maxLength(MAX_LINE),
    v.check((value) => !!value.trim(), "A line cannot be empty."),
  ),
});

export const changeLines = {
  method: "PUT",
  path: "/meetings/:id/lines",
  input: v.object({ lines: v.pipe(v.array(change), v.minLength(1), v.maxLength(20000)) }),
  output: v.object({ changed: integer }),
} as const;
export const mergeLines = {
  method: "POST",
  path: "/meetings/:id/merge",
  input: v.object({ idx: v.optional(integer) }),
  output: v.object({ merged: integer }),
} as const;
export type LineChange = v.InferOutput<typeof change>;
