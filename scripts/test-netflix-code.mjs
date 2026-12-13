import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { orderReference, startInterfaceServer } from "./interface-fixture.mjs";

let browser, server;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: "chrome" });
  server = await startInterfaceServer();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const requestId = "550e8400-e29b-41d4-a716-446655440000";
const account = { id: "fixture-inventory", email: "netflix@example.test", profile_name: "Profil de test" };
const order = {
  order_id: orderReference, status: "active", payment_status: "paid", amount: 600,
  items: [{ name: "Netflix Premium 1 mois", service: "Netflix", quantity: 1 }],
  accounts: [account],
};

async function openOrders(language, pendingCount, { lifetimeMs = 180_000, stopWith } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const requests = [];
    const page = await context.newPage();
    await page.clock.install();
    await context.addInitScript(lang => localStorage.setItem("aura_language", lang), language);
    await context.route("**/*", route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== server.origin) return route.abort();
      if (pathname === "/api/my-orders") return route.fulfill({ json: { orders: [order] } });
      if (pathname !== "/api/get-netflix-otp") return route.continue();
      const request = route.request().postDataJSON();
      requests.push(request);
      if (!request.login_request_id) return route.fulfill({ status: 202, json: {
        request_id: requestId, expires_at: new Date(Date.now() + lifetimeMs).toISOString(),
      } });
      if (stopWith) return route.fulfill(stopWith);
      if (requests.length <= pendingCount + 1) return route.fulfill({
        status: 404, json: { code: "NETFLIX_CODE_PENDING", error: "Aucun code Netflix récent n’a été trouvé." },
      });
      return route.fulfill({ json: { success: true, code: "1234" } });
    });
    await page.goto(server.origin + "/#order");
    const decline = page.locator("#decline-marketing");
    if (await decline.isVisible()) await decline.click();
    const button = page.locator(".get-netflix-code");
    const message = page.locator(".netflix-code-result");
    await button.click();
    await message.waitFor({ state: "visible" });
    return { context, page, button, message, requests };
  } catch (error) {
    await context.close();
    throw error;
  }
}

const waiting = {
  fr: "On attend le mail de Netflix. La recherche continue automatiquement.",
  en: "Waiting for the Netflix email. We’ll keep checking automatically.",
  ar: "بانتظار رسالة Netflix. سنواصل البحث تلقائيًا.",
};
for (const [language, text] of Object.entries(waiting)) {
  test(`affiche un code retardé sans nouveau clic en ${language}`, async () => {
    const { context, page, button, message, requests } = await openOrders(language, 1);
    try {
      await button.click();
      await message.getByText(text, { exact: true }).waitFor({ timeout: 4000 });
      assert.equal(requests.length, 2);
      assert.equal(await button.isDisabled(), true);
      await page.clock.fastForward(17_000);
      await message.locator("strong").waitFor({ timeout: 4000 });
      assert.equal(await message.locator("strong").textContent(), "1234");
      assert.deepEqual(requests.map(value => value.login_request_id), [undefined, requestId, requestId]);
      assert.equal(await button.isEnabled(), true);
    } finally { await context.close(); }
  });
}

test("arrête la recherche et propose une nouvelle demande à l’expiration", async () => {
  const { context, page, button, message, requests } = await openOrders("fr", 8, { lifetimeMs: 12_000 });
  try {
    await button.click();
    await message.getByText(waiting.fr, { exact: true }).waitFor({ timeout: 4000 });
    await page.clock.fastForward(13_000);
    await message.getByText("La demande Netflix a expiré. Prépare une nouvelle connexion.", { exact: true }).waitFor({ timeout: 4000 });
    await page.clock.fastForward(60_000);
    assert.equal(requests.length, 2);
    assert.equal(await button.innerText(), "Préparer la connexion");
  } finally { await context.close(); }
});

test("ne relance pas une recherche limitée par l’API", async () => {
  const error = "Trop de tentatives. Réessayez dans une minute.";
  const { context, page, button, message, requests } = await openOrders("fr", 0, {
    stopWith: { status: 429, json: { error } },
  });
  try {
    await button.click();
    await message.getByText(error, { exact: true }).waitFor({ timeout: 4000 });
    await page.clock.fastForward(60_000);
    assert.equal(requests.length, 2);
    assert.equal(await button.isEnabled(), true);
  } finally { await context.close(); }
});

test("arrête les tentatives automatiques et garde la demande disponible pour réessayer", async () => {
  const { context, page, button, message, requests } = await openOrders("fr", 8);
  try {
    await button.click();
    await message.getByText(waiting.fr, { exact: true }).waitFor();
    for (let index = 0; index < 3; index++) {
      const response = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/get-netflix-otp");
      await page.clock.fastForward(17_000);
      await response;
      await page.clock.runFor(50);
    }
    await message.getByText("Le mail Netflix n’est pas encore arrivé.", { exact: false }).waitFor();
    await page.clock.fastForward(65_000);
    assert.equal(requests.length, 5);
    assert.ok(requests.slice(1).every(value => value.login_request_id === requestId));
    assert.equal(await button.innerText(), "Obtenir le code");
    assert.equal(await button.isEnabled(), true);
  } finally { await context.close(); }
});

