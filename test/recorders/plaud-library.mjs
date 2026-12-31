import assert from "node:assert/strict";

export async function checkPlaudLibrary(page, account) {
  const original = structuredClone(account);
  const cloud = [
    { id: "a", name: "Design review", durationSeconds: 723, createdAt: "2026-11-11T14:34:12Z" },
    { id: "b", name: "Kickoff", durationSeconds: 982, meeting: { id: "existing", folderId: "shared" } },
    { id: "__proto__", name: "Operations", durationSeconds: 620 },
    { id: "d", name: "Roadmap", meeting: { id: "bin", folderId: null, inTrash: true } },
  ];
  const reads = [],
    imports = [];
  const list = "**/api/integrations/plaud/plaud-oauth/recordings";
  const send = "**/api/integrations/plaud/plaud-oauth/import";
  const jobs = "**/api/recorders/jobs/picked-*";
  let expired = false;
  await page.route(list, async (r) => {
    if (expired) {
      account.status = "needs_reconnect";
      return r.fulfill({ status: 409, json: { code: "invalid_grant" } });
    }
    const body = r.request().postDataJSON();
    reads.push(body);
    if (body.cursor === "more") return r.fulfill({ json: { items: cloud.slice(1) } });
    return r.fulfill({ json: { items: cloud.slice(0, 2), next: { page: 1, cursor: "more" } } });
  });
  await page.route(send, async (r) => {
    imports.push(r.request().postDataJSON());
    return r.fulfill({ status: 202, json: { job: "picked-" + imports.length } });
  });
  await page.route(jobs, async (r) => {
    const n = Number(r.request().url().split("picked-")[1]);
    if (n === 2) return r.fulfill({ json: { state: "failed", result: { code: "destination" } } });
    const { fileId, folderId } = imports[n - 1];
    const file = cloud.find((item) => item.id === fileId);
    // Sync won the race for the last file. The server supplies its real project.
    file.meeting = { id: "m" + n, folderId: n === 3 ? "shared" : folderId };
    return r.fulfill({
      json: {
        state: "done",
        result: { items: [{ status: n === 3 ? "existing" : "created", ...file.meeting }] },
      },
    });
  });

  const button = (name) => page.getByRole("button", { name, exact: true });
  const library = page.locator(".recorder-library");
  const rows = library.locator(".library-row");
  const pick = async (trigger, name) => {
    await trigger.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  assert.equal(reads.length, 0);
  await button("Browse recordings").click();
  await library.getByText("Design review", { exact: true }).waitFor();
  await library.getByText("12:03", { exact: true }).waitFor();
  assert.equal(await rows.count(), 2);
  assert.equal(await library.locator("input:checked").count(), 0);
  assert.equal(await library.locator(".doway-auto,.doway-battery,.doway-space,.doway-free").count(), 0);
  assert.match(await library.innerText(), /Auto-sync includes unselected recordings/);
  await button("Load more recordings").click();
  await library.getByText("Operations", { exact: true }).waitFor();
  assert.equal(await rows.count(), 4);
  assert.deepEqual(reads, [
    { revision: 1, page: 1 },
    { revision: 1, page: 1, cursor: "more" },
  ]);
  await library.locator(".library-tabs button").last().click();
  assert.equal(await rows.count(), 2);
  assert.equal(await rows.locator("input").count(), 0);
  assert.equal(await rows.first().getByRole("link").getAttribute("href"), "/m/existing");
  await library.getByText("Restore", { exact: true }).waitFor();
  assert.doesNotMatch(await library.innerText(), /Free up|Delete after import/);
  await library.locator(".library-tabs button").nth(1).click();
  assert.equal(await rows.count(), 2);
  await library.getByText("Select all", { exact: true }).click();
  assert.equal(await rows.locator("input:checked").count(), 2);
  await library.getByText("Deselect all", { exact: true }).click();
  assert.equal(await rows.locator("input:checked").count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await rows.first().locator(".library-name").click();
  await rows.nth(1).locator(".library-name").click();
  await pick(library.locator(".library-actions .destination-trigger"), "Shared project");
  await pick(rows.nth(1).locator(".destination-trigger"), "Unassigned");
  await button("Refresh recordings").click();
  await button("Import 2 recordings").waitFor();
  assert.equal(await rows.first().locator(".destination-trigger").innerText(), "Shared project");
  assert.equal(imports.length, 0);
  await button("Import 2 recordings").click();
  await button("Stop after this file").waitFor();
  assert(await button("Back to Plaud").isDisabled());
  await library.getByText("Choose a project you can edit.").waitFor({ timeout: 9000 });
  assert.equal(await rows.count(), 1);
  await button("Retry import").click();
  await library.getByText("1 already imported", { exact: true }).waitFor();
  assert.deepEqual(imports, [
    { revision: 1, fileId: "a", folderId: "shared" },
    { revision: 1, fileId: "__proto__", folderId: null },
    { revision: 1, fileId: "__proto__", folderId: null },
  ]);
  await library.locator(".library-tabs button").last().click();
  assert.equal(await rows.count(), 4);
  assert.equal(await rows.nth(2).locator(".library-saved").innerText(), "Shared project");

  // New files can appear on a later page. Stop between files without losing the remaining selection.
  cloud.push({ id: "e", name: "Planning" }, { id: "f", name: "Standup" });
  await button("Refresh recordings").click();
  await library.locator(".library-tabs button").nth(1).click();
  await library.getByText("Standup", { exact: true }).waitFor();
  await library.getByText("Select all", { exact: true }).click();
  await button("Import 2 recordings").click();
  await button("Stop after this file").click();
  await library.getByText("1 recording imported", { exact: true }).waitFor();
  assert.deepEqual(imports.slice(3), [{ revision: 1, fileId: "e", folderId: null }]);
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.locator("input:checked").count(), 1);
  assert.match(await rows.innerText(), /Standup/);
  assert.deepEqual(account, original);

  // Auto-sync still covers the file that the user did not send. Update the list without another import.
  account.status = "syncing";
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await library.getByText(/Syncing with Plaud/).waitFor();
  assert(await button("Import recording").isDisabled());
  cloud.at(-1).meeting = { id: "auto-standup", folderId: null };
  account.status = "active";
  account.lastSyncSummary = { ...original.lastSyncSummary, at: Date.now() };
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await library.getByText("No new recordings.", { exact: true }).waitFor();
  assert.equal(imports.length, 4);

  expired = true;
  await button("Refresh recordings").click();
  await library.getByText("Go back and reconnect Plaud.", { exact: true }).waitFor();
  await button("Back to Plaud").click();
  await button("Reconnect Plaud").waitFor();
  assert.equal(await button("Browse recordings").count(), 0);
  Object.assign(account, original);
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await button("Browse recordings").waitFor();
  expired = false;
  await page.setViewportSize({ width: 1280, height: 720 });
  await button("Browse recordings").click();
  await rows.first().waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".plaud-browse:focus").waitFor();
  for (const url of [list, send, jobs]) await page.unroute(url);
}
