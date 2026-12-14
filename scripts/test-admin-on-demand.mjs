// A10 : le code de l'administration est un fichier à part. Les visiteurs et
// les clients ne le téléchargent jamais ; un administrateur le reçoit à
// l'ouverture de l'administration, une seule fois. Un échec de chargement est
// annoncé et la visite suivante réessaie. Données fictives ; l'API est simulée.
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

const adminChunk = /\/assets\/admin-[^/]+\.js$/;
const customer = {
  id: "customer-fixture", email: "client@example.invalid", full_name: "Client Test",
  phone: "0555000000", is_admin: false, email_confirmed: true,
};

// session: undefined keeps the fixture administrator; null signs out;
// an object replaces the signed-in user.
async function openSite({ language = "fr", path = "/", session, failAdminChunk = 0 }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await context.addInitScript(value => localStorage.setItem("aura_language", value), language);
  const chunkRequests = [];
  let failuresLeft = failAdminChunk;
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.origin) return route.abort();
    if (adminChunk.test(url.pathname)) {
      chunkRequests.push(url.pathname);
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return route.abort("connectionfailed");
      }
    }
    if (url.pathname === "/api/session" && session !== undefined) {
      return route.fulfill({ json: session ? { authenticated: true, user: session } : { authenticated: false } });
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(server.origin + path);
  await page.waitForFunction(expected => document.documentElement.lang === expected && Boolean(document.body.dataset.route), language);
  return { context, page, errors, chunkRequests };
}

async function visit(page, route) {
  await page.evaluate(name => { window.location.hash = name; }, route);
  await page.waitForFunction(() => document.body.dataset.route && document.readyState === "complete");
}

const adminVisible = page => page.locator("#admin-data").waitFor({ state: "visible" });

test("visiteur : accueil, boutique, FAQ et lien d’administration sans code admin", { timeout: 30000 }, async () => {
  const { context, page, errors, chunkRequests } = await openSite({ session: null });
  try {
    for (const route of ["products", "faq", "admin"]) await visit(page, route);
    // A visitor asking for the admin view sees no admin data.
    assert.equal(await page.evaluate(() => document.body.dataset.route), "admin");
    assert.equal(await page.locator("#admin-data").isVisible(), false);
    await page.waitForLoadState("networkidle");
    assert.deepEqual(chunkRequests, []);
    assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").some(entry => /\/assets\/admin-/.test(entry.name))), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("client connecté : commandes et lien d’administration sans code admin", { timeout: 30000 }, async () => {
  const { context, page, errors, chunkRequests } = await openSite({ session: customer, path: "/#order" });
  try {
    await page.waitForFunction(() => document.body.dataset.route === "order");
    await visit(page, "admin");
    await visit(page, "products");
    await page.waitForLoadState("networkidle");
    assert.deepEqual(chunkRequests, []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("administrateur : code admin reçu à l’ouverture de l’administration, une seule fois", { timeout: 30000 }, async () => {
  const { context, page, errors, chunkRequests } = await openSite({});
  try {
    // Signed in on the home page: nothing admin is fetched yet.
    await page.waitForLoadState("networkidle");
    assert.deepEqual(chunkRequests, []);

    await visit(page, "admin");
    await adminVisible(page);
    assert.equal(chunkRequests.length, 1);
    // The dashboard is the real one: tabs respond and the stock list renders.
    await page.locator("#admin-stock-tab").click();
    await page.locator("#admin-stock-form").waitFor({ state: "visible" });

    await visit(page, "products");
    await visit(page, "admin");
    await adminVisible(page);
    assert.equal(chunkRequests.length, 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("administrateur, lien direct vers l’administration : tableau de bord affiché", { timeout: 30000 }, async () => {
  const { context, page, errors, chunkRequests } = await openSite({ path: "/#admin" });
  try {
    await adminVisible(page);
    assert.equal(chunkRequests.length, 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const [language, message] of [
  ["fr", "L’administration n’a pas pu se charger. Vérifiez la connexion puis réessayez."],
  ["en", "The administration could not load. Check your connection and try again."],
  ["ar", "تعذّر تحميل الإدارة. تحقّق من الاتصال ثم أعد المحاولة."],
]) {
  test(`${language} · échec de chargement du code admin : message, puis nouvel essai réussi`, { timeout: 30000 }, async () => {
    const { context, page, errors, chunkRequests } = await openSite({ language, path: "/#admin", failAdminChunk: 1 });
    try {
      await page.waitForFunction(expected => document.getElementById("toast-message")?.textContent === expected, message);
      assert.equal(chunkRequests.length, 1);

      await visit(page, "products");
      await visit(page, "admin");
      await adminVisible(page);
      assert.equal(chunkRequests.length, 2);
      // The failed download is handled: no uncaught error reaches the page.
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}
