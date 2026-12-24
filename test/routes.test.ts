import { expect, test } from "vitest";
import app from "../worker/index";
import { routes, checkedPath } from "../shared/contracts/routes";
test("all documented API methods and paths match the mounted Worker", () => {
  const actual = new Set(
    app.routes
      .filter((r) => r.method !== "ALL" && r.path.startsWith("/api/"))
      .map((r) => r.method + " " + r.path.slice(4)),
  );
  expect([...actual].sort()).toEqual(
    Object.entries(routes)
      .flatMap(([method, paths]) => paths.map((path) => method + " " + path))
      .sort(),
  );
});
test("dynamic requests must use a registered method and path", () => {
  const path = "/meetings/abc/attachments?name=a%2Fb";
  expect(checkedPath("POST", path)).toBe(path);
  for (const bad of ["/meetings//attachments", "/meetings/a/b/attachments", "/meetings/%2E./attachments"])
    expect(() => checkedPath("POST", bad)).toThrow();
  expect(() => checkedPath("PATCH", path)).toThrow();
});
