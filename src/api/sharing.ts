import { type Level, type LinkChange, type PublicLink, type Sharing } from "../../shared/types";
import { call, read } from "./transport";

type Kind = "folders" | "meetings";

export const sharingApi = {
  star: (kind: Kind, id: string, on: boolean) => call(`/${kind}/${id}/star`, on ? "PUT" : "DELETE"),
  sharing: (kind: Kind, id: string) => read<Sharing>(`/${kind}/${id}/sharing`),
  share: (kind: Kind, id: string, person: string, level: Level) =>
    call(`/${kind}/${id}/sharing/${person}`, "PUT", { level }),
  shareAll: (kind: Kind, id: string, everyone: Level) =>
    call(`/${kind}/${id}/sharing`, "PATCH", { everyone }),
  publicLink: (id: string) => read<PublicLink | null>(`/meetings/${id}/public`),
  /** Makes the link or changes it. What is left out stays as it was. */
  setPublicLink: async (id: string, change: LinkChange) =>
    (await (await call(`/meetings/${id}/public`, "PUT", change)).json()) as PublicLink,
  removePublicLink: (id: string) => call(`/meetings/${id}/public`, "DELETE"),
};
