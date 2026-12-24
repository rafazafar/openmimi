export type UploadedPart = { partNumber: number; etag: string };
export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_SIZE = 4 * 1024 ** 3;
