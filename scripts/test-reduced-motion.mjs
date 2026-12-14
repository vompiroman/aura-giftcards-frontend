// A09 : les défilements déclenchés en JavaScript respectent
// prefers-reduced-motion, et la cible reste visible sous l'en-tête collant.
// Données fictives ; l'API admin est simulée (fixture locale et navigateur).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

let browser, server;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  server = await startInterfaceServer();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const inventory = [
  { id: "stock-a1", service: "Netflix", account_email: "compte-a@example.test", profile_name: "Profil A1", is_used: false, created_at: "2026-12-01T10:00:00Z" },
];

async function openSite({ reducedMotion, path = "/", width = 390 }) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion });
  await context.addInitScript(() => {
    localStorage.setItem("aura_language", "fr");
    // Record the behavior of every programmatic scroll.
    window.__scrolls = [];
    const record = (kind, original) => function (...args) {
      const options = args[0];
      window.__scrolls.push({ kind, behavior: options && typeof options === "object" ? options.behavior ?? "auto" : "auto" });
      return original.apply(this, args);
    };
    Element.prototype.scrollIntoView = record("scrollIntoView", Element.prototype.scrollIntoView);
    window.scrollTo = record("scrollTo", window.scrollTo);
  });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.origin) return route.abort();
    if (url.pathname === "/api/admin/inventory") return route.fulfill({ json: { inventory } });
    if (url.pathname === "/api/admin/all-orders") return route.fulfill({ json: { orders: [], total: 0, total_pages: 0 } });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(server.origin + path);
  await page.waitForFunction(() => document.documentElement.lang === "fr" && Boolean(document.body.dataset.route));
  await page.evaluate(() => { window.__scrolls = []; });
  return { context, page, errors };
}

const takeScrolls = page => page.evaluate(() => window.__scrolls.splice(0).map(scroll => `${scroll.kind}:${scroll.behavior}`));
const settled = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// Runs the navigations and actions whose scroll the audit names.
async function scrollActions(page) {
  const seen = {};
  await page.locator('footer .route-link[data-route="faq"]').first().click();
  await settled(page);
  seen.route = await takeScrolls(page);

  await page.locator('footer .route-link[data-route="home"][data-scroll="how"]').click();
  await settled(page);
  seen.section = await takeScrolls(page);

  await page.locator("#home-tracking-example-button").click();
  await settled(page);
  seen.trackingExample = await takeScrolls(page);
  return seen;
}

test("mouvement réduit · aucun défilement animé, cible visible sous l’en-tête", { timeout: 30000 }, async () => {
  const { context, page, errors } = await openSite({ reducedMotion: "reduce" });
  try {
    const seen = await scrollActions(page);
    assert.deepEqual(seen, {
      route: ["scrollTo:instant"],
      section: ["scrollIntoView:instant"],
      trackingExample: ["scrollIntoView:instant"],
    });

    // Back on the section: its heading is not hidden by the sticky header.
    await page.locator('footer .route-link[data-route="home"][data-scroll="how"]').click();
    await settled(page);
    const geometry = await page.evaluate(() => ({
      header: document.querySelector("header").getBoundingClientRect().bottom,
      heading: document.querySelector("#how h2").getBoundingClientRect().top,
    }));
    assert.ok(geometry.heading >= geometry.header, JSON.stringify(geometry));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const width of [390, 1440]) test(`${width}px · mouvement réduit · formulaire d’ajout de stock admin, sans animation et sous l’en-tête`, { timeout: 30000 }, async () => {
  const { context, page } = await openSite({ reducedMotion: "reduce", path: "/#admin", width });
  try {
    await page.locator("#admin-stock-tab").click();
    const add = page.locator(".admin-add-profiles-to-account").first();
    await add.waitFor({ state: "attached" });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await takeScrolls(page);
    if (!(await add.isVisible())) await page.locator(".admin-toggle-stock-profiles").first().click();
    await add.click();
    await settled(page);
    assert.deepEqual(await takeScrolls(page), ["scrollIntoView:instant"]);
    // The header and, when stuck, the admin tabs cover the top of the viewport.
    const geometry = await page.evaluate(() => ({
      covered: Math.max(...["header", "#admin-tabs"].map(selector => document.querySelector(selector).getBoundingClientRect().bottom)),
      form: document.getElementById("admin-stock-form").getBoundingClientRect().top,
      focused: document.activeElement?.name,
    }));
    assert.equal(geometry.focused, "profile_name");
    assert.ok(geometry.form >= geometry.covered, JSON.stringify(geometry));
  } finally {
    await context.close();
  }
});

test("sans préférence · les défilements restent animés", { timeout: 30000 }, async () => {
  const { context, page } = await openSite({ reducedMotion: "no-preference" });
  try {
    assert.deepEqual(await scrollActions(page), {
      route: ["scrollTo:smooth"],
      section: ["scrollIntoView:smooth"],
      trackingExample: ["scrollIntoView:smooth"],
    });
  } finally {
    await context.close();
  }
});

test("la préférence est relue à chaque défilement (changement en cours de visite)", { timeout: 30000 }, async () => {
  const { context, page } = await openSite({ reducedMotion: "no-preference" });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator('footer .route-link[data-route="faq"]').first().click();
    await settled(page);
    assert.deepEqual(await takeScrolls(page), ["scrollTo:instant"]);
  } finally {
    await context.close();
  }
});
