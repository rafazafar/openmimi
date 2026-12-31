import { expect, test } from "vitest";
import { folderPath, foldersInOrder } from "../shared/library";

test("folder lists preserve sibling order and can put starred projects first", () => {
  const folders = [
    { id: "child", parentId: "first" },
    { id: "first", parentId: null },
    { id: "star", parentId: null, starred: true },
    { id: "nested", parentId: "child" },
    { id: "sibling", parentId: "first", starred: true },
    { id: "other", parentId: "star" },
  ];
  const order = foldersInOrder(folders);
  const starred = foldersInOrder(folders, { starredFirst: true });
  expect(order.map(({ folder }) => folder.id)).toEqual([
    "first",
    "child",
    "nested",
    "sibling",
    "star",
    "other",
  ]);
  expect(starred.map(({ folder }) => folder.id)).toEqual([
    "star",
    "other",
    "first",
    "child",
    "nested",
    "sibling",
  ]);
  for (const { folder, path, depth } of order) {
    expect(path).toEqual(folderPath(folders, folder.id));
    expect(depth).toBe(path.length - 1);
  }
  expect(foldersInOrder(folders)).toEqual(order);
  expect(foldersInOrder([])).toEqual([]);
});
