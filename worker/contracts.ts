import { safeParse, type GenericSchema, type InferOutput } from "valibot";
import { bad, json } from "./http";

export async function input<S extends GenericSchema>(
  c: Parameters<typeof json>[0],
  schema: S,
): Promise<InferOutput<S>> {
  const result = safeParse(schema, await json(c));
  if (!result.success) throw bad(result.issues[0].message);
  return result.output;
}
