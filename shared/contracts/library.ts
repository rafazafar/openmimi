import * as v from "valibot";

function text(label: string, limit: number) {
  const message = `${label} must be 1 to ${limit} characters.`;
  return v.pipe(v.string(message), v.maxLength(limit, message), v.trim(), v.nonEmpty(message));
}
const name = text("Name", 100);
const parentId = v.optional(v.nullable(text("Folder", 80)));
const level = v.picklist([0, 1, 2], "Unknown access level.");

export const folderCreate = {
  method: "POST",
  path: "/folders",
  input: v.object({ name, parentId, private: v.optional(v.boolean()) }),
  output: v.object({ id: v.string() }),
} as const;
export const folderEdit = {
  method: "PATCH",
  path: "/folders/:id",
  input: v.object({ name: v.optional(name), parentId }),
  output: v.void(),
} as const;
export type Resource = "folders" | "meetings";
export const sharingPath = (resource: Resource, id: string) => `/${resource}/${id}/sharing` as const;
export const personPath = <P extends string>(resource: Resource, id: string, person: P) =>
  `${sharingPath(resource, id)}/${person}` as const;
export const sharingEdit = {
  method: "PATCH",
  path: sharingPath,
  input: v.object({ everyone: level }),
  output: v.void(),
} as const;
export const personEdit = {
  method: "PUT",
  path: personPath,
  input: v.object({ level }),
  output: v.void(),
} as const;
export type FolderCreate = v.InferOutput<typeof folderCreate.input>;
export type FolderEdit = v.InferOutput<typeof folderEdit.input>;
