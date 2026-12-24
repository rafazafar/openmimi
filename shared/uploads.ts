export type UploadedPart = { partNumber: number; etag: string };
export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_SIZE = 4 * 1024 ** 3;

export function isPart(value: unknown, expected: number): value is UploadedPart {
  return (
    typeof value === "object" &&
    value !== null &&
    "partNumber" in value &&
    value.partNumber === expected &&
    "etag" in value &&
    typeof value.etag === "string" &&
    value.etag.length > 0
  );
}

export async function partReceipt(response: Response, expected: number): Promise<UploadedPart> {
  const receipt: unknown = await response.json();
  if (!isPart(receipt, expected)) throw new Error("Invalid upload receipt.");
  return receipt;
}
