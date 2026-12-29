# OpenMimi website

Use Node.js 22 or later. Run these commands from the site directory.

```sh
npm ci
npm run build
npx wrangler dev
```

Edit the homepages in `src/build.mjs`. Each call to `t` contains English, Japanese and Simplified Chinese in that order. The privacy page text is in `src/privacy*.html`. Edit the interactions in `src/site.js` and the styles in `public/style.css`.

Commit the generated HTML, JavaScript, fonts and sitemap in `public/` with the source changes. Cloudflare serves this directory directly. The website does not require access to an OpenMimi installation.

Check all three languages at desktop and phone widths. Select each timestamp in the sample meeting. Check the links and privacy pages with JavaScript disabled. Test the optional read-aloud control on a device with a speech voice for the selected language.

See [credits](public/credits.txt) for artwork, type and code sources.

## January 2027

Run `npm ci` at the repository root to install Playwright. In `site`, run `npm test` with `CHROME` set to the Chrome executable. The tests use the built site and a browser clock. Set `LIVE=1` to check the public site with the same clock. The clock changes only in the test browser.

The site loads the game from January 1 at 00:00 through January 31, 2027, Japan time. It saves completion in local storage for this browser and site. All three languages use the same entry.
