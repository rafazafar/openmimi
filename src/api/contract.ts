import { parse, type GenericSchema, type InferInput, type InferOutput } from "valibot";
import { call } from "./transport";

export async function send<I extends GenericSchema, O extends GenericSchema>(
  contract: { method: string; input: I; output: O },
  path: string,
  body: InferInput<I>,
): Promise<InferOutput<O>> {
  const response = await call(path, contract.method, body);
  return parse(contract.output, response.status === 204 ? undefined : await response.json());
}

type Keys<Path extends string> = Path extends `${string}:${infer Key}/${infer Tail}`
  ? Key | Keys<Tail>
  : Path extends `${string}:${infer Key}`
    ? Key
    : never;
export function endpoint<Path extends string>(path: Path, params: Record<Keys<Path>, string | number>) {
  return path.replace(/:([a-zA-Z]+)/g, (_, key: Keys<Path>) => encodeURIComponent(params[key]));
}
