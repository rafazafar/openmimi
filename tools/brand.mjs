// Run from the repository root after editing src/openmimi.svg. Use CHROME to select a browser.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { withBrowser } from "../test/helpers/browser.mjs";

const master = readFileSync("src/openmimi.svg", "utf8");
const [, blue] = master.match(/<svg .*?color="(#[a-f0-9]+)"/i);
const [theme] = master.match(/<style>.*?<\/style>/s);
const [, people] = master.match(/<g id="people"[^>]*>(.*?)<\/g>/s);
const square = (content, color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" color="${color}" fill="currentColor">
  <title>openmimi</title>
  ${content}
</svg>\n`;

const favicon = square(theme + people.trimEnd(), blue);
for (const directory of ["public", "public/ja", "public/p/assets"]) {
  writeFileSync(directory + "/icon.svg", favicon);
}
copyFileSync("src/openmimi.svg", "public/ja/openmimi.svg");

function tile(scale = 0.665, radius = 7.25) {
  const pad = (16 - 16 * scale).toFixed(2);
  return square(
    `<rect width="32" height="32" rx="${radius}" fill="${blue}"/>
  <g transform="translate(${pad} ${pad}) scale(${scale})">${people}</g>`,
    "#fff",
  );
}

const app = tile();
writeFileSync("public/app-icon.svg", app);
await withBrowser(async (browser) => {
  const page = await browser.newPage();
  async function png(file, size, svg) {
    const data = await page.evaluate(
      async ({ size, svg }) => {
        const img = new Image();
        img.src = "data:image/svg+xml," + encodeURIComponent(svg);
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        canvas.getContext("2d").drawImage(img, 0, 0, size, size);
        return canvas.toDataURL().split(",")[1];
      },
      { size, svg },
    );
    writeFileSync(file, Buffer.from(data, "base64"));
  }
  for (const size of [192, 512]) await png(`public/icon-${size}.png`, size, app);
  // The device adds the corner mask. Keep the figures inside the central safe circle.
  await png("public/icon-maskable.png", 512, tile(0.56, 0));
  await png("public/apple-touch-icon.png", 180, tile(0.665, 0));
  for (const size of [16, 32, 48, 128]) {
    await png(`extension/public/icon${size}.png`, size, size <= 32 ? tile(0.75) : app);
  }
});
