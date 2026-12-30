import assert from "node:assert/strict";
import { chromium } from "playwright-core";

export async function withBrowser(run, options = {}) {
  const browser = await chromium.launch({
    channel: "chromium",
    executablePath: process.env.CHROME ?? process.env.CHROME_PATH,
    ...options,
  });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}

export async function recorderPage(browser, timeout) {
  const page = await browser.newPage({ locale: "en-US", permissions: ["microphone"] });
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return { page, errors };
}

/** Check the corners too. A recording link can cover the transparent part of the checkbox. */
export async function checkSelectionTarget(input, minimum = 44) {
  await input.scrollIntoViewIfNeeded();
  const bounds = await input.evaluate((el) => {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const reachable = [left + 2, right - 2].every((x) =>
      [top + 2, bottom - 2].every((y) => document.elementFromPoint(x, y) === el),
    );
    return { width, height, reachable, label: el.getAttribute("aria-label") };
  });
  assert(bounds.width >= minimum && bounds.height >= minimum && bounds.reachable, JSON.stringify(bounds));
}
