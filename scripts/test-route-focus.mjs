// A04 : après une navigation interne explicite, le focus va sur le titre de la
// vue ouverte. Données fictives : l'API n'est pas appelée (requêtes externes coupées).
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

async function openSite({ width, language, path = "/" }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  await context.addInitScript(value => localStorage.setItem("aura_language", value), language);
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.origin) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "API simulée indisponible" } });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(server.origin + path);
  await page.waitForFunction(expected => document.documentElement.lang === expected && Boolean(document.body.dataset.route), language);
  return { context, page, errors };
}

// Where focus is: the active view, whether it is that view's visible title,
// and whether it is visible at all.
const focusState = page => page.evaluate(() => {
  const element = document.activeElement;
  const view = element?.closest?.("[data-view]");
  const visibleTitle = view && [...view.querySelectorAll("h1")].find(title => title.getClientRects().length);
  return {
    route: document.body.dataset.route,
    view: view?.dataset.view || null,
    tag: element?.tagName,
    id: element?.id || null,
    isTitle: Boolean(visibleTitle) && element === visibleTitle,
    visible: Boolean(element?.getClientRects().length),
    text: (element?.textContent || "").trim().slice(0, 60),
  };
});

async function activate(page, locator) {
  await locator.focus();
  await page.keyboard.press("Enter");
}

async function expectTitleFocus(page, route) {
  await page.waitForFunction(expected => document.body.dataset.route === expected, route);
  const state = await focusState(page);
  assert.equal(state.view, route, `focus in the ${route} view: ${JSON.stringify(state)}`);
  assert.ok(state.isTitle && state.visible && state.text, `focus on the visible title: ${JSON.stringify(state)}`);
  // The next Tab stays in the opened view instead of restarting from the page top.
  await page.keyboard.press("Tab");
  const next = await focusState(page);
  assert.equal(next.view, route, `Tab after ${route}: ${JSON.stringify(next)}`);
  await page.keyboard.press("Shift+Tab");
}

for (const [width, language] of [[320, "fr"], [390, "en"], [390, "ar"], [1440, "fr"]]) {
  test(`${width}px ${language} · accueil → boutique → fiche → panier au clavier, puis Précédent et Suivant`, { timeout: 30000 }, async () => {
    const { context, page, errors } = await openSite({ width, language });
    try {
      // Loading a page never moves focus by itself.
      assert.equal((await focusState(page)).tag, "BODY");

      await activate(page, page.locator('[data-view="home"] .route-link[data-route="products"]').first());
      await expectTitleFocus(page, "products");

      await activate(page, page.locator('footer .route-link[data-route="landing-netflix"]'));
      await expectTitleFocus(page, "landing-netflix");

      await activate(page, page.locator('[data-view="landing-netflix"] .landing-add-product').first());
      await page.waitForFunction(() => document.getElementById("cart-count")?.textContent === "1");
      await activate(page, page.locator("#header-cart-button"));
      await expectTitleFocus(page, "cart");

      // Back and Forward are navigations too: focus follows the view shown.
      await page.goBack();
      await expectTitleFocus(page, "landing-netflix");
      await page.goBack();
      await expectTitleFocus(page, "products");
      await page.goForward();
      await expectTitleFocus(page, "landing-netflix");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test("390px · un lien vers une section place le focus sur son titre", { timeout: 30000 }, async () => {
  const { context, page } = await openSite({ width: 390, language: "fr", path: "/#faq" });
  try {
    assert.equal((await focusState(page)).tag, "BODY");
    await activate(page, page.locator('footer .route-link[data-route="home"][data-scroll="how"]'));
    await page.waitForFunction(() => document.body.dataset.route === "home");
    const focused = await page.evaluate(() => ({
      inHow: Boolean(document.activeElement.closest("#how")),
      tag: document.activeElement.tagName,
    }));
    assert.deepEqual(focused, { inHow: true, tag: "H2" });
  } finally {
    await context.close();
  }
});

test("390px · menu mobile : le focus ne reste pas sur un lien masqué", { timeout: 30000 }, async () => {
  const { context, page } = await openSite({ width: 390, language: "fr" });
  try {
    await activate(page, page.locator("#mobile-menu-toggle"));
    await activate(page, page.locator('#mobile-menu .route-link[data-route="faq"]'));
    await expectTitleFocus(page, "faq");
  } finally {
    await context.close();
  }
});

test("390px · le lien « Aller au contenu » garde son propre focus", { timeout: 30000 }, async () => {
  const { context, page } = await openSite({ width: 390, language: "fr" });
  try {
    await page.keyboard.press("Tab");
    assert.equal((await focusState(page)).id, "skip-to-content");
    await page.keyboard.press("Enter");
    assert.equal((await focusState(page)).id, "main-content");
  } finally {
    await context.close();
  }
});
