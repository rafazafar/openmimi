import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { googleProfile, openProfile } from "./google.ts";

test(
  "profile persists after closing Chromium and sign-out removes it",
  { skip: !process.env.CHROMIUM },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mimi-profile-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const first = await openProfile(dir);
    await first.addCookies([
      {
        name: "fixture",
        value: "one",
        url: "https://example.test/",
        expires: Math.floor(Date.now() / 1000) + 3600,
      },
    ]);
    await first.close();
    const reopened = await openProfile(dir);
    assert.equal((await reopened.cookies("https://example.test/"))[0]?.value, "one");
    await reopened.close();
    const runner = googleProfile(
      dir,
      () => {},
      () => false,
    );
    assert.equal(runner.status, "checking");
    const ctx = await runner.browser();
    await ctx.route("**/*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<button aria-label="Google Account: Test">Test</button>',
      }),
    );
    await runner.check();
    assert.equal(runner.status, "ready");
    await runner.message("google:" + crypto.randomUUID() + ':{"action":"logout"}');
    assert.equal(runner.status, "guest");
    assert.equal(existsSync(dir), false);
  },
);

test(
  "an interrupted setup releases the runner without deleting an existing profile",
  { skip: !process.env.CHROMIUM },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mimi-signin-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const messages: string[] = [];
    const g = googleProfile(
      dir,
      (s) => messages.push(s),
      () => false,
    );
    const id = "google:" + crypto.randomUUID() + ":";
    const ctx = await g.browser();
    await ctx.route("**/*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<a href="https://accounts.google.com/ServiceLogin">Sign in</a>',
      }),
    );
    await g.check();
    assert.equal(g.status, "expired");
    const start = g.message(id + '{"action":"login"}');
    await g.disconnect();
    await start;
    assert.ok(existsSync(dir));
    assert.equal(g.status, "expired");
    assert.ok(messages.includes(id + "close"));
  },
);
