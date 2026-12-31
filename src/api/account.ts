import {
  type Member,
  type Person,
  type Role,
  type Session,
  type SpeakerPerson,
  type UserSettings,
  type WorkspaceSettings,
} from "../../shared/accounts";
import { call, read } from "./transport";

export const accountApi = {
  session: () => read<Session>("/session"),
  login: (password: string) => call("/login", "POST", { password }),
  logout: () => call("/logout", "POST"),
  setLogo: (picture: Blob | null) =>
    picture ? call("/workspace/logo", "PUT", picture) : call("/workspace/logo", "DELETE"),
  people: () => read<Person[]>("/people"),
  speakerPeople: () => read<SpeakerPerson[]>("/speaker-people"),
  addSpeakerPerson: async (name: string) =>
    (await (await call("/speaker-people", "POST", { name })).json()) as { id: string; name: string },
  renameSpeakerPerson: (id: string, name: string) => call(`/speaker-people/${id}`, "PATCH", { name }),
  removeSpeakerPerson: (id: string) => call(`/speaker-people/${id}`, "DELETE"),
  members: () => read<Member[]>("/members"),
  deleteMember: (id: string) => call(`/members/${id}`, "DELETE"),
  setRole: (id: string, role: Role) => call(`/members/${id}/role`, "PUT", { role }),
  /** null puts a choice back to its default. */
  changeMe: (change: { name?: string } & { [K in keyof UserSettings]: UserSettings[K] | null }) =>
    call("/me", "PATCH", change),
  setPicture: (picture: Blob | null) =>
    picture ? call("/me/picture", "PUT", picture) : call("/me/picture", "DELETE"),
  changeWorkspace: (change: Partial<WorkspaceSettings>) => call("/workspace", "PATCH", change),
};
