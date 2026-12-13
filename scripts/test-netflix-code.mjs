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

async function openOrders(language, pendingCount, { lifetimeMs = 180_000, stopWith, accounts = order.accounts } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const requests = [];
    const page = await context.newPage();
    await page.clock.install();
    await context.addInitScript(lang => localStorage.setItem("aura_language", lang), language);
    await context.route("**/*", route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== server.origin) return route.abort();
      if (pathname === "/api/my-orders") return route.fulfill({ json: { orders: [{ ...order, accounts }] } });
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
    const button = page.locator(".get-netflix-code").first();
    const message = page.locator(".netflix-code-result").first();
    await button.waitFor({ state: "visible" });
    return { context, page, button, message, requests };
  } catch (error) {
    await context.close();
    throw error;
  }
}

const copy = {
  fr: { button: "Obtenir le code", waiting: "Demande maintenant un nouveau code sur Netflix. Il s’affichera ici automatiquement." },
  en: { button: "Get the code", waiting: "Request a new code on Netflix now. It will appear here automatically." },
  ar: { button: "الحصول على الرمز", waiting: "اطلب الآن رمزًا جديدًا على Netflix. سيظهر هنا تلقائيًا." },
};
for (const [language, { button: buttonText, waiting }] of Object.entries(copy)) {
  test(`affiche un code retardé sans nouveau clic en ${language}`, async () => {
    const { context, page, button, message, requests } = await openOrders(language, 1);
    try {
      assert.equal(await button.innerText(), buttonText);
      const guide = page.locator("#netflix-connection-guide");
      await page.locator(".open-netflix-guide").click();
      assert.ok((await guide.locator("li").first().innerText()).includes(buttonText));
      await page.locator("#netflix-guide-close").click();
      const pending = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/get-netflix-otp" && reply.status() === 404);
      await button.click();
      await pending;
      await message.getByText(waiting, { exact: true }).waitFor({ timeout: 4000 });
      assert.equal(await message.getByRole("link").getAttribute("href"), "https://www.netflix.com/login");
      await page.clock.runFor(50);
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
    await message.getByText(copy.fr.waiting, { exact: true }).waitFor({ timeout: 4000 });
    await page.clock.fastForward(13_000);
    await message.getByText("La demande Netflix a expiré. Clique à nouveau sur « Obtenir le code ».", { exact: true }).waitFor({ timeout: 4000 });
    await page.clock.fastForward(60_000);
    assert.equal(requests.length, 2);
    assert.equal(await button.innerText(), copy.fr.button);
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

test("continue à chercher pendant la demande sans exposer une deuxième étape", async () => {
  const { context, page, button, message, requests } = await openOrders("fr", 4);
  try {
    const pending = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/get-netflix-otp" && reply.status() === 404);
    await button.click();
    await pending;
    await message.getByText(copy.fr.waiting, { exact: true }).waitFor();
    await page.clock.runFor(50);
    for (let index = 0; index < 4; index++) {
      const response = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/get-netflix-otp");
      await page.clock.fastForward(17_000);
      await response;
      await page.clock.runFor(50);
    }
    await message.locator("strong").waitFor();
    assert.equal(requests.length, 6);
    assert.ok(requests.slice(1).every(value => value.login_request_id === requestId));
    assert.equal(await button.innerText(), copy.fr.button);
    assert.equal(await button.isEnabled(), true);
  } finally { await context.close(); }
});

test("affiche le code sous le profil demandé quand la commande contient plusieurs profils", async () => {
  const secondAccount = { ...account, id: "other-fixture-inventory", profile_name: "Second profil" };
  const { context, page, requests } = await openOrders("fr", 0, { accounts: [account, secondAccount] });
  try {
    const controls = page.locator("[data-netflix-code-control]");
    await controls.nth(1).locator("button").click();
    await controls.nth(1).locator(".netflix-code-result strong").waitFor();
    assert.equal(await controls.nth(0).locator(".netflix-code-result").isVisible(), false);
    assert.deepEqual(requests.map(value => value.inventory_id), [secondAccount.id, secondAccount.id]);
  } finally { await context.close(); }
});
