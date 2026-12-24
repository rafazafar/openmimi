import { library } from "../worker/library";
import { expect, test } from "vitest";
import { parse } from "valibot";
import { folderCreate, folderEdit, sharingEdit, personEdit } from "../shared/contracts/library";

test("folder edits preserve the difference between no move and a move to root", () => {
  expect(parse(folderEdit.input, { name: " Renamed " })).toEqual({ name: "Renamed" });
  expect(parse(folderEdit.input, { parentId: null })).toEqual({ parentId: null });
  expect(() => parse(folderCreate.input, { name: "  " })).toThrow();
  expect(() => parse(folderCreate.output, { id: 2 })).toThrow();
  expect(() => parse(folderCreate.input, { name: "Private", private: "true" })).toThrow();
});
test("only numeric sharing levels are valid", () => {
  for (const value of [null, "1", -1, 3, true]) {
    expect(() => parse(sharingEdit.input, { everyone: value })).toThrow();
    expect(() => parse(personEdit.input, { level: value })).toThrow();
  }
  expect(parse(personEdit.input, { level: 0 })).toEqual({ level: 0 });
});

test("the Worker mounts each library contract at its declared path and method", () => {
  const routes = library.routes.map((route) => [route.method, route.path]);
  for (const contract of [folderCreate, folderEdit])
    expect(routes).toContainEqual([contract.method, contract.path]);
  for (const kind of ["folders", "meetings"] as const) {
    expect(routes).toContainEqual([sharingEdit.method, sharingEdit.path(kind, ":id")]);
    expect(routes).toContainEqual([personEdit.method, personEdit.path(kind, ":id", ":person")]);
  }
});
