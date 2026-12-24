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
