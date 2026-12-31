import assert from "node:assert/strict";
import { withBrowser } from "./helpers/browser.mjs";
import { homeFixtures, origin, serveWorkspace } from "./fixtures/home.mjs";

const statuses = [];
async function settings(browser, mobile = false) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 800 },
    locale: "en-US",
    reducedMotion: "reduce",
    isMobile: mobile,
    hasTouch: mobile,
    permissions: ["microphone"],
  });
  page.setDefaultTimeout(4000);
  page.on("pageerror", (error) => statuses.push(error.message));
  const data = homeFixtures();
  const s = data["/api/session"];
  Object.assign(s, {
    admin: !mobile,
    firstAdmin: !mobile,
    access: true,
    mail: !mobile,
    speech: "elevenlabs",
    liveSpeech: true,
    summaries: true,
  });
  s.me.email = "alex@example.test";
  const member = { joined: Date.now(), records: 0, role: "member", fixed: false };
  data["/api/members"] = [
    { ...member, ...s.me, role: "admin" },
    { ...member, id: "boss", name: "Boss", email: "boss@example.test", role: "admin", fixed: true },
    { ...member, id: "sam", name: "Sam", email: "sam@example.test" },
  ];
  const changes = [];
  await serveWorkspace(page, data, (request, path) => {
    if (path === "/api/me" || path === "/api/workspace") {
      const change = request.postDataJSON();
      changes.push({ path, change });
      if (changes.length === 1) return { status: 409, json: { error: "Try again." } };
      if (path === "/api/workspace") Object.assign(s.workspace, change);
      else if (change.name) s.me.name = change.name;
      else Object.assign(s.me.settings, change);
      return { status: 204 };
    }
    if (path === "/api/members/sam" && request.method() === "DELETE") {
      data["/api/members"].pop();
      return { status: 204 };
    }
  });
  await page.goto(origin + "/settings");
  await page.getByRole("heading", { name: "Profile" }).waitFor();
  return { page, changes };
}

await withBrowser(async (browser) => {
  const { page, changes } = await settings(browser);
  const edit = page.getByRole("button", { name: "Edit name" });
  await edit.click();
  const name = page.getByRole("textbox", { name: "User name" });
  await name.fill("  Alex Morgan  ");
  await name.press("Enter");
  await page.getByText("Try again.", { exact: true }).waitFor();
  assert.equal(await name.inputValue(), "  Alex Morgan  ");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator(".settings-name strong", { hasText: "Alex Morgan" }).waitFor();
  await edit.click();
  await name.fill("Cancel this edit");
  await name.press("Escape");
  assert.equal(await page.locator(".settings-name strong").textContent(), "Alex Morgan");

  await page.getByRole("radio", { name: "Dark" }).check();
  await page.reload();
  assert(await page.getByRole("radio", { name: "Dark" }).isChecked());
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.getByRole("radio", { name: "Dark" }).press("ArrowRight");
  assert(await page.getByRole("radio", { name: "System" }).isChecked());

  await page.keyboard.press("/");
  const find = page.getByRole("searchbox", { name: "Search settings" });
  assert(await find.evaluate((el) => document.activeElement === el));
  await find.fill("no such setting");
  await page.getByText("No matching settings").waitFor();
  await find.press("Escape");
  assert.equal(await find.inputValue(), "");
  await page.route(
    "**/api/usage",
    (route) => route.fulfill({ status: 503, json: { error: "Usage unavailable" } }),
    { times: 1 },
  );
  await find.fill("storage");
  await find.press("Enter");
  await page.waitForURL(origin + "/settings/workspace");
  const usage = page.locator(".usage-panel");
  await usage.getByText("Usage unavailable").waitFor();
  await usage.getByRole("button", { name: "Retry" }).click();
  await usage.getByText("47", { exact: true }).waitFor();
  await edit.click();
  const workspace = page.getByRole("textbox", { name: "Workspace name" });
  await workspace.fill("Design team");
  await workspace.press("Enter");
  await page.locator(".settings-name strong", { hasText: "Design team" }).waitFor();
  await page.getByRole("link", { name: "Notifications" }).click();
  await Promise.all([
    page.waitForResponse((r) => r.url() === origin + "/api/session"),
    page.getByRole("combobox", { name: "Email language" }).selectOption("ja"),
  ]);
  assert.deepEqual(changes, [
    { path: "/api/me", change: { name: "Alex Morgan" } },
    { path: "/api/me", change: { name: "Alex Morgan" } },
    { path: "/api/workspace", change: { name: "Design team" } },
    { path: "/api/me", change: { mailLanguage: "ja" } },
  ]);
  await page.getByRole("link", { name: "Members", exact: true }).click();
  const remove = page.getByRole("button", { name: /Delete account for/ });
  const memberSearch = page.getByRole("searchbox", { name: "Search members" });
  await memberSearch.fill(" SAM@EXAMPLE ");
  await remove.waitFor();
  assert.equal(await page.locator(".member-list tbody tr").count(), 1);
  await memberSearch.fill("boss");
  await remove.waitFor({ state: "detached" });
  await memberSearch.clear();
  await remove.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await remove.click();
  await dialog.getByRole("button", { name: "Delete account" }).click();
  await page.getByText("Account deleted.").waitFor();
  await remove.waitFor({ state: "detached" });
  await page.close();

  const { page: phone, changes: memberChanges } = await settings(browser, true);
  const drawer = phone.getByRole("dialog");
  await phone.goto(origin + "/settings/vocabulary");
  await phone.getByRole("button", { name: "Menu", exact: true }).tap();
  const current = drawer.locator('[aria-current="page"]');
  await current.waitFor();
  assert(await current.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
  await drawer.getByRole("searchbox").fill("notifications");
  await drawer.locator("summary", { hasText: "Notifications" }).tap();
  await drawer.getByText("Email is not set up on this server.").waitFor();
  await drawer.getByRole("searchbox").fill("transcription language");
  await drawer.getByRole("link", { name: "Transcription & minutes" }).tap();
  await phone.waitForURL(origin + "/settings/preferences");
  await drawer.waitFor({ state: "hidden" });
  const spoken = phone.getByRole("combobox", { name: "Transcription language" });
  await spoken.selectOption("auto");
  await phone.reload();
  assert.equal(await spoken.inputValue(), "auto");
  for (const select of await phone.getByRole("combobox").all()) {
    const rect = await select.boundingBox();
    assert(rect.width >= 320 && rect.height >= 44);
  }
  await phone.goto(origin + "/settings/workspace");
  await phone.getByRole("heading", { name: "Workspace details" }).waitFor();
  assert.equal(await phone.getByRole("button", { name: "Edit name" }).count(), 0);
  await phone.goto(origin + "/settings");
  await phone.getByRole("combobox", { name: "Display language" }).selectOption("ja");
  await phone.getByRole("radio", { name: "ダーク" }).tap();
  for (const current of ["", "preferences", "templates", "vocabulary"]) {
    await phone.goto(origin + "/settings" + (current ? "/" + current : ""));
    await phone.locator(".settings-content h1").waitFor();
    assert.equal(await phone.locator("html").getAttribute("lang"), "ja");
    for (const width of [320, 390, 821, 1024]) {
      await phone.setViewportSize({ width, height: 800 });
      assert(
        await phone.locator(".settings > main").evaluate((el) => el.scrollWidth <= el.clientWidth),
        current + " at " + width + "px",
      );
    }
  }
  assert.deepEqual(memberChanges, []);
  assert.deepEqual(statuses, []);
  await phone.close();
});
