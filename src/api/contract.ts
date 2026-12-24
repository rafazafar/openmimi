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
