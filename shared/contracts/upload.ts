import * as v from "valibot";
import { isLanguage, type Language } from "../meetings";
import { text } from "./fields";

const sizeError = "The file is empty.";
export const beginUpload = {
  method: "POST",
  path: "/meetings",
  input: v.object({
    filename: text("File name", 300),
    contentType: v.optional(v.unknown()),
    language: v.custom<Language>(isLanguage, "Unknown language."),
    size: v.pipe(v.number(sizeError), v.integer(sizeError), v.minValue(1, sizeError)),
    folderId: v.optional(v.unknown()),
    event: v.optional(v.unknown()),
  }),
  output: v.object({ id: v.pipe(v.string(), v.nonEmpty()) }),
} as const;
