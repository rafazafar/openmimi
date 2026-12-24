import {
  type Member,
  type Person,
  type Role,
  type Session,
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
  members: () => read<Member[]>("/members"),
  setRole: (id: string, role: Role) => call(`/members/${id}/role`, "PUT", { role }),
  /** null puts a choice back to its default. */
  changeMe: (change: { name?: string } & { [K in keyof UserSettings]: UserSettings[K] | null }) =>
    call("/me", "PATCH", change),
  setPicture: (picture: Blob | null) =>
    picture ? call("/me/picture", "PUT", picture) : call("/me/picture", "DELETE"),
  changeWorkspace: (change: Partial<WorkspaceSettings>) => call("/workspace", "PATCH", change),
};
