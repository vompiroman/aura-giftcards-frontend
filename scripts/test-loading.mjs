// Returning visitors keep styles, fonts and images; the fonts of the first
// screen are requested with the page, in the language of the page.
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const root = new URL("../", import.meta.url);
const vercel = JSON.parse(await readFile(new URL("vercel.json", root), "utf8"));
// Vercel applies every matching rule in order; the last value of a header wins.
const cacheControl = path => vercel.headers
  .filter(rule => new RegExp("^" + rule.source + "$").test(path))
  .flatMap(rule => rule.headers)
  .filter(header => header.key === "Cache-Control").at(-1)?.value;
const FOREVER = "public, max-age=31536000, immutable";
const page = path => readFile(new URL("dist" + path + "/index.html", root), "utf8");
const preloads = html => [...html.matchAll(/<link\b[^>]*rel="preload"[^>]*>/g)].map(([tag]) => tag.match(/href="([^"]+)"/)[1]);

test("cache · styles et polices gardés, sous un nom qui change avec leur contenu", async () => {
  const html = await page("");
  const stylesheets = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map(([tag]) => tag.match(/href="([^"]+)"/)[1]);
  assert.equal(stylesheets.length, 1);
  // Nothing is displayed before it: it must not wait behind fonts and scripts.
  for (const path of ["", "/ar", "/netflix-algerie"]) {
    const first = (await page(path)).match(/<link\b[^>]*rel="(?:stylesheet|preload)"|<script\b[^>]*src=/)[0];
    assert.match(first, /stylesheet/, path);
  }
  assert.match(stylesheets[0], /^\/assets\/[\w.-]+-[\w-]{8}\.css$/);
  assert.equal(cacheControl(stylesheets[0]), FOREVER);
  const css = await readFile(new URL("dist" + stylesheets[0], root), "utf8");
  const fonts = [...css.matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map(match => match[1]);
  assert.ok(fonts.length >= 19, String(fonts.length));
  // The security policy only allows font files, not fonts inlined in the CSS.
  assert.doesNotMatch(css, /url\(["']?data:/);
  for (const font of fonts) {
    assert.match(font, /^\/assets\/[\w.-]+-[\w-]{8}\.woff2$|^\/fonts\/[a-z]+-v\d+-[\w-]+\.woff2$/);
    assert.equal(cacheControl(font), FOREVER, font);
    await access(new URL("dist" + font, root));
  }
});

test("polices · la police du texte ne retarde pas la feuille de style", async () => {
  // Measured: at the default priority, the first display came 30 to 80 ms later.
  assert.match(await page(""), /<link\b(?=[^>]*href="\/fonts\/dmsans-)(?=[^>]*fetchpriority="low")[^>]*>/);
});

test("cache · images gardées un jour, pages et API toujours vérifiées", () => {
  for (const image of ["/aura-logo-mark.webp", "/netflix.svg", "/favicon-48.png", "/logo.png"]) {
    assert.equal(cacheControl(image), "public, max-age=86400", image);
  }
  for (const path of ["/", "/ar", "/netflix-algerie", "/en/netflix-algerie", "/legal", "/api/session", "/sitemap.xml"]) {
    assert.equal(cacheControl(path), undefined, path);
  }
  assert.equal(cacheControl("/index.html"), "public, max-age=0, must-revalidate");
});

let browser, server;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  server = await startInterfaceServer({ authenticated: false });
});
after(async () => { await browser?.close(); await server?.close(); });

for (const path of ["", "/netflix-algerie", "/en", "/ar", "/ar/netflix-algerie"]) for (const width of [390, 1366]) {
  test(`polices · ${path || "/"} · ${width}px · préchargées, toutes utiles, une seule fois`, { timeout: 20000 }, async () => {
    const expected = preloads(await page(path));
    const family = path.startsWith("/ar") ? /tajawal-v\d+-arabic/ : /(manrope|dmsans)-v\d+-latin-/;
    assert.ok(expected.length >= 2 && expected.length <= 4, expected.join());
    assert.ok(expected.every(href => family.test(href)), expected.join());
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    const requests = [];
    await context.route("**/*", route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
    const tab = await context.newPage();
    tab.on("request", request => { const { pathname } = new URL(request.url()); if (pathname.endsWith(".woff2")) requests.push(pathname); });
    // Without the preloads, the page must ask for the same files by itself.
    await context.route(url => url.pathname === (path || "/"), async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/<link\b[^>]*rel="preload"[^>]*>/g, "") });
    }, { times: 1 });
    try {
      await tab.goto(server.origin + (path || "/"));
      await tab.evaluate(() => document.fonts.ready);
      const needed = [...new Set(requests)];
      assert.ok(expected.every(href => needed.includes(href)), `préchargées ${expected} ; utilisées ${needed}`);
      requests.length = 0;
      await tab.goto("about:blank");
      await tab.goto(server.origin + (path || "/"));
      await tab.evaluate(() => document.fonts.ready);
      assert.equal(requests.length, new Set(requests).size, requests.join());
    } finally { await context.close(); }
  });
}
