import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

let browser, server;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  server = await startInterfaceServer();
});
after(async () => { await browser?.close(); await server?.close(); });

for (const [lang, label] of [["fr", "Payée par virement BaridiMob"], ["ar", "مدفوعة بتحويل بريدي موب"], ["en", "Paid by BaridiMob transfer"]]) {
  test(`BaridiMob admin · ${lang} · annulation, montant exact, doublon et mise à jour`, { timeout: 30000 }, async () => {
    const context = await browser.newContext({ timezoneId: "America/Los_Angeles", viewport: { width: lang === "en" ? 1200 : 320, height: 740 } });
    try {
      await context.addInitScript(value => localStorage.setItem("aura_language", value), lang);
      const order = {
        order_id: "ORD-11111111-2222-4333-8444-555555555555", status: "pending", payment_status: "unpaid",
        amount: 600, can_confirm_baridimob: true, created_at: "2026-12-14T00:00:00Z", items: [],
      };
      const calls = [];
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname === "/api/my-orders") return route.fulfill({ json: {orders: [{ ...order, items: [{name: "Netflix Premium 1 mois"}] }]} });
        if (url.pathname === "/api/admin/all-orders") {
          const paid = { ...order, subscription_starts_on: null, baridimob_received_on: null, expires_at: null, order_id: "ORD-CARD-PAID", payment_status: "paid", payment_confirmation_source: "slickpay_api", can_confirm_baridimob: false };
          return route.fulfill({ json: { orders: [order, paid], total: 2, total_pages: 1 } });
        }
        if (url.pathname === "/api/admin/confirm-baridimob") {
          calls.push(route.request().postDataJSON());
          if (calls.length === 1) return route.fulfill({ status: 409, json: { error: "Cette référence de virement a déjà été utilisée." } });
          Object.assign(order, { subscription_starts_on: calls.at(-1).received_on, expires_at: "2025-02-27T23:00:00Z", baridimob_received_on: calls.at(-1).received_on, payment_status: "paid", payment_confirmation_source: "baridimob", can_confirm_baridimob: false });
          return route.fulfill({ json: { payment_status: "paid", awaiting_manual_activation: true } });
        }
        return route.continue();
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(7000);
      await page.goto(server.origin + "/#admin");
      await page.waitForFunction(expected => document.documentElement.lang === expected && Boolean(document.body.dataset.route), lang);
      await page.locator("#admin-orders-tab").click();
      const open = page.locator(".admin-baridimob");
      await open.click();
      const dialog = page.locator("dialog[open]");
      assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(calls.length, 0);
      await open.click();
      const submit = dialog.locator("button[type=submit]");
      await dialog.locator("[name=reference]").fill("REF-12345");
      await dialog.locator("[name=amount]").fill("599");
      await submit.click();
      assert.equal(calls.length, 0);
      const receipt = dialog.locator("[name=received_on]");
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Algiers" }).format(new Date());
      assert.equal(await receipt.inputValue(), today);
      assert.equal(await receipt.getAttribute("max"), today);
      await dialog.locator("[name=verified]").check();
      await receipt.fill("2099-12-31");
      await submit.click();
      assert.ok(await receipt.evaluate(el => el.validity.rangeOverflow));
      await receipt.fill("");
      assert.ok(await receipt.evaluate(el => el.validity.valueMissing));
      await receipt.fill("2025-01-31");
      await submit.click();
      await dialog.locator('[role=alert]').waitFor();
      assert.equal(calls.length, 0);
      await dialog.locator("[name=amount]").fill("600,00");
      await submit.click();
      await dialog.getByText(/déjà été utilisée|already been used|مستخدم بالفعل/).waitFor();
      assert.equal(await receipt.inputValue(), "2025-01-31");
      await dialog.locator("[name=reference]").fill("REF-45678");
      await submit.click();
      await page.locator("#admin-orders-list").getByText(label).waitFor();
      const date = page.locator('#admin-orders-list time[datetime="2025-01-31"]');
      await date.waitFor();
      if (lang === "fr") assert.match(await date.textContent(), /31 janvier 2025/);
      assert.equal(await open.count(), 0);
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[1], { order_id: order.order_id, amount: 600, verified: true, received_on: "2025-01-31", reference: "REF-45678" });
      if (lang === "fr") {
        assert.match(await date.locator("..").textContent(), /début de l’abonnement/);
        await page.locator("#admin-orders-list").getByText("Expiration le 28 février 2025").waitFor();
      }
      await page.goto(server.origin + "/#order");
      const start = page.locator("[data-subscription-start]");
      await start.waitFor();
      if (lang === "fr") {
        assert.match(await start.textContent(), /31 janvier 2025/);
        await page.locator("#my-orders-content").getByText("Expiration le 28 février 2025").waitFor();
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
