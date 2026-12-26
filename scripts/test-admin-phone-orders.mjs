import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";
import { orderPhone } from "../src/admin-phone-order.js";

let browser, server;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  server = await startInterfaceServer();
});
after(async () => { await browser?.close(); await server?.close(); });

test("Numéros mobiles complets uniquement", () => {
  for (const input of ["05 55 12 34 56", "00213 555123456", "+213 (0)555 12 34 56", "555123456"]) {
    assert.equal(orderPhone(input), "+213555123456");
  }
  for (const input of ["05551234567", "06551234", "ORD-0555123456", "mail@example.test"]) {
    assert.equal(orderPhone(input), "");
  }
});

for (const [lang, width] of [["fr", 1280], ["en", 320], ["ar", 320]]) {
  test(`Commande par téléphone · ${lang} · recherche, création puis accès à BaridiMob`, { timeout: 35000 }, async () => {
    const context = await browser.newContext({ viewport: { width, height: 860 } });
    try {
      await context.addInitScript(value => localStorage.setItem("aura_language", value), lang);
      const phone = "+213555123456";
      const email = "client@example.test";
      const offer = "Netflix Premium 1 mois";
      const offers = { [offer]: 600, "Spotify Family 1 mois": 800, "Snapchat+ 3 mois": 2000 };
      const created = [], errors = [], searches = [];
      const order = {
        order_id: "ORD-TEST-PHONE", assigned_email: email, customer_whatsapp: phone, status: "pending",
        amount: 600, payment_status: "unpaid", can_confirm_baridimob: true, items: [{ name: offer, quantity: 1 }],
        created_at: "2026-12-14T12:00:00Z",
      };
      const list = orders => ({ orders, total: orders.length, total_pages: 1 });
      await context.route("**/*", async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname === "/api/admin/all-orders") {
          const match = url.searchParams.get("search") === order.order_id;
          return route.fulfill({ json: list(match && created.length ? [order] : []) });
        }
        if (url.pathname === "/api/admin/orders-by-phone") {
          const query = req.postDataJSON().phone;
          searches.push([req.method(), query, url.search]);
          return route.fulfill({ json: query === phone
            ? { ...list([]), creation: { phone, email: lang === "en" ? "" : email, offers } }
            : list([{ ...order, order_id: "ORD-EXISTING", customer_whatsapp: query }]) });
        }
        if (url.pathname === "/api/admin/phone-order") {
          created.push(req.postDataJSON());
          return route.fulfill({ status: 201, json: { order_id: order.order_id, payment_status: "unpaid" } });
        }
        if (url.pathname === "/api/admin/confirm-baridimob") errors.push("unexpected payment");
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(9000);
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(server.origin + "/#admin");
      await page.waitForFunction(expected => document.documentElement.lang === expected && Boolean(document.body.dataset.route), lang);
      await page.locator("#admin-orders-tab").click();
      const search = page.locator("#admin-order-search");
      await search.fill("06 55 12 34 56");
      await page.getByText("ORD-EXISTING").waitFor();
      const create = page.locator("#admin-new-phone-order");
      assert.equal(await create.count(), 0);
      await search.fill("05 55");
      assert.equal(await page.locator(".admin-baridimob").count(), 0);
      await search.fill("05 55 12 34 56");
      await create.waitFor();
      assert.deepEqual(searches.map(s => s.slice(0, 2)), [["POST", "+213655123456"], ["POST", phone]]);
      assert.ok(searches.every(s => !s[2].includes("55123456")));
      await create.click();
      await page.keyboard.press("Escape");
      assert.equal(created.length, 0);
      await create.click();
      const dialog = page.locator("dialog[open]");
      const recipient = dialog.locator("[name=email]");
      assert.equal(await recipient.inputValue(), lang === "en" ? "" : email);
      if (lang === "en") await recipient.fill(email);
      const select = dialog.locator("[name=offer]");
      await select.selectOption("Snapchat+ 3 mois");
      assert.ok(await dialog.locator("[name=username]").isVisible());
      await select.selectOption("Spotify Family 1 mois");
      assert.ok(await dialog.locator("[data-credentials]").isVisible());
      await dialog.locator("[name=confirmed]").check();
      await select.selectOption(offer);
      assert.ok(!await dialog.locator("[name=confirmed]").isChecked());
      assert.match(await dialog.locator("output").textContent(), /600/);
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await dialog.locator("[name=confirmed]").check();
      await dialog.locator("button[type=submit]").click();
      await page.getByText(order.order_id).waitFor();
      assert.deepEqual(created, [{ phone, email, offer, expected_amount: 600, confirmed: true }]);
      await page.locator(".admin-baridimob").click();
      await page.locator("#baridimob-title").waitFor();
      await page.keyboard.press("Escape");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
