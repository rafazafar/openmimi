import { sharingEdit, personEdit, type Resource as Kind } from "../../shared/contracts/library";
import { send } from "./contract";
import { type Level, type Sharing } from "../../shared/library";
import { type LinkChange, type PublicLink } from "../../shared/sharing";
import { call, read } from "./transport";

export const sharingApi = {
  star: (kind: Kind, id: string, on: boolean) => call(`/${kind}/${id}/star`, on ? "PUT" : "DELETE"),
  sharing: (kind: Kind, id: string) => read<Sharing>(`/${kind}/${id}/sharing`),
  share: (kind: Kind, id: string, person: string, level: Level) =>
    send(personEdit, personEdit.path(kind, id, person), { level }),
  shareAll: (kind: Kind, id: string, everyone: Level) =>
    send(sharingEdit, sharingEdit.path(kind, id), { everyone }),
  publicLink: (id: string) => read<PublicLink | null>(`/meetings/${id}/public`),
  /** Makes the link or changes it. What is left out stays as it was. */
  setPublicLink: async (id: string, change: LinkChange) =>
    (await (await call(`/meetings/${id}/public`, "PUT", change)).json()) as PublicLink,
  removePublicLink: (id: string) => call(`/meetings/${id}/public`, "DELETE"),
};
