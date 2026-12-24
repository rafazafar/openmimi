import * as v from "valibot";
export function text(label: string, limit: number) {
  const message = `${label} must be 1 to ${limit} characters.`;
  return v.pipe(v.string(message), v.maxLength(limit, message), v.trim(), v.nonEmpty(message));
}
