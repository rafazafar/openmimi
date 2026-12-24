import { type Language } from "../../shared/meetings";
import { PART_SIZE, type UploadedPart } from "../../shared/uploads";
import { call, persist } from "./transport";
import { meetingsApi } from "./meetings";

/** Uploads in 8 MB parts, three at a time, so a dropped connection costs one part and not the whole file. */
export async function upload(
  file: Blob,
  filename: string,
  language: Language,
  folderId: string | null,
  onProgress: (fraction: number) => void,
  onMade?: (id: string) => void,
  event?: { id: string; title: string },
): Promise<string> {
  const { id } = (await (
    await call("/meetings", "POST", {
      filename,
      contentType: file.type,
      size: file.size,
      language,
      folderId,
      event,
    })
  ).json()) as { id: string };
  onMade?.(id);
  try {
    const count = Math.ceil(file.size / PART_SIZE),
      parts: UploadedPart[] = [];
    let next = 0;
    const worker = async () => {
      while (next < count) {
        const n = next++;
        parts[n] = await persist(
          async () =>
            (
              await call(
                `/meetings/${id}/parts/${n + 1}`,
                "PUT",
                file.slice(n * PART_SIZE, (n + 1) * PART_SIZE),
              )
            ).json() as Promise<UploadedPart>,
        );
        onProgress(parts.filter(Boolean).length / count);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    await persist(() => call(`/meetings/${id}/complete`, "POST", { parts }));
    return id;
  } catch (e) {
    await meetingsApi.remove(id).catch(() => undefined);
    throw e;
  }
}
