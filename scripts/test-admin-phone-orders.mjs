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

for (const [lang, width, guest] of [["fr", 1280], ["en", 320], ["ar", 320], ["fr", 320, true], ["ar", 320, true]]) {
  test(`Commande par téléphone · ${lang} ${guest ? "sans compte" : "avec compte"} · recherche, création puis accès à BaridiMob`, { timeout: 35000 }, async () => {
    const context = await browser.newContext({ viewport: { width, height: 860 } });
    try {
      await context.addInitScript(value => localStorage.setItem("aura_language", value), lang);
      const phone = "+213555123456";
      const email = "client@example.test";
      const hint = lang === "en" || (guest && lang === "fr") ? "" : email;
      const offer = "Netflix Premium 1 mois";
      const offers = { [offer]: 600, "Spotify Family 1 mois": 800, "Snapchat+ 3 mois": 2000 };
      const created = [], errors = [], searches = [];
      const order = {
        order_id: "ORD-TEST-PHONE", assigned_email: guest ? null : email, admin_phone_guest: !!guest, customer_whatsapp: phone, status: "pending",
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
            ? { ...list([]), creation: { phone, email: hint, offers } }
            : { ...list([{ ...order, order_id: "ORD-EXISTING", customer_whatsapp: query }]),
                creation: { phone: query, email: "", multiple_accounts: true, offers } } });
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
      await create.click();
      assert.equal(await page.locator("#admin-order-customer-phone").inputValue(), "+213655123456");
      assert.equal(await page.locator("#admin-order-customer-email").inputValue(), "");
      if (lang === "fr") await page.getByText(/Plusieurs comptes correspondent/).waitFor();
      await page.keyboard.press("Escape");
      await search.fill("05 55");
      assert.equal(await create.count(), 0);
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
      assert.equal(await recipient.inputValue(), hint);
      if (guest) {
        assert.equal(await recipient.evaluate(el => el.required), false);
        if (hint) await recipient.fill("");
        assert.equal(await dialog.locator("[name=phone]").inputValue(), phone);
        if (lang === "fr") await dialog.getByText("Client sans compte").waitFor();
      }
      if (lang === "en") await recipient.fill(email);
      const select = dialog.locator("[name=offer]");
      await select.selectOption("Snapchat+ 3 mois");
      assert.ok(await dialog.locator("[name=username]").isVisible());
      await select.selectOption("Spotify Family 1 mois");
      assert.ok(await dialog.locator("[data-credentials]").isVisible());
      if (guest && lang === "fr") assert.match(await dialog.locator("[data-credentials]").textContent(), /WhatsApp/);
      await dialog.locator("[name=confirmed]").check();
      await select.selectOption(offer);
      assert.ok(!await dialog.locator("[name=confirmed]").isChecked());
      assert.match(await dialog.locator("output").textContent(), /600/);
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await dialog.locator("[name=confirmed]").check();
      await dialog.locator("button[type=submit]").click();
      await page.getByText(order.order_id).waitFor();
      assert.deepEqual(created, [{ phone, ...(guest ? { guest: true } : { email }), offer, expected_amount: 600, confirmed: true }]);
      await page.locator(".admin-baridimob").click();
      await page.locator("#baridimob-title").waitFor();
      if (guest) await dialog.getByText(phone, { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

for (const [lang, width] of [["fr", 1280], ["ar", 320]]) {
  test(`Sélection d’un compte · ${lang} · téléphone et e-mail`, { timeout: 40000 }, async () => {
    const context = await browser.newContext({ viewport: { width, height: 850 }, hasTouch: width === 320 });
    try {
      await context.addInitScript(value => localStorage.setItem("aura_language", value), lang);
      const a = { name: "Amel Benali", id: "11111111-0000-4000-a000-000000000001", email: "amel@example.test", phone: "+213776123456" };
      const b = { name: "Amine Saidi", id: "11111111-0000-4000-a000-000000000002", email: "amine@example.test", phone: "+213776987654" };
      const empty = { orders: [], total: 0, total_pages: 1 };
      const offers = { "Netflix Premium 1 mois": 600 };
      const selections = [], submitted = [], errors = [];
      let releaseSlow;
      const slow = new Promise(resolve => { releaseSlow = resolve; });
      await context.route("**/*", async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname === "/api/admin/customer-suggestions") {
          const { prefix } = req.postDataJSON();
          if (req.method() !== "POST" || url.search) errors.push("query in URL");
          if (prefix === "amel") await slow;
          return route.fulfill({ json: { customers: prefix === "amel" ? [a] : prefix.startsWith("ami") ? [b] : [a,b] } });
        }
        if (url.pathname === "/api/admin/orders-by-customer") {
          const id = req.postDataJSON().customer_user_id;
          selections.push(id);
          if (url.searchParams.get("search")) errors.push("contact in URL");
          return route.fulfill({ json: id === b.id
            ? { orders: [{ order_id: "ORD-EXISTING", assigned_email: b.email, customer_whatsapp: b.phone, status: "pending", payment_status: "unpaid", items: [], amount: 600 }], total: 1, total_pages: 1, creation: { customer_user_id: id, offers } }
            : { ...empty, creation: { customer_user_id: id, offers } } });
        }
        if (url.pathname === "/api/admin/phone-order") {
          submitted.push(req.postDataJSON());
          return route.fulfill({ json: { order_id: "ORD-NEW", payment_status: "unpaid" } });
        }
        if (url.pathname === "/api/admin/all-orders") return route.fulfill({ json: empty });
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(server.origin + "/#admin");
      await page.locator("#admin-orders-tab").click();
      await page.locator("#decline-marketing").click();
      const input = page.locator("#admin-order-search");
      const summary = page.locator("#admin-selected-customer");
      const item = page.locator("#admin-order-search-suggestions [role=option]");
      await input.fill("+213776");
      await item.nth(1).waitFor();
      assert.ok((await item.nth(1).textContent()).includes(b.phone));
      assert.ok(await item.nth(1).evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0));
      if (width === 320) await item.nth(1).tap();
      else await item.nth(1).click();
      await page.getByText("ORD-EXISTING").waitFor();
      assert.equal(await input.inputValue(), b.phone);
      assert.ok((await summary.textContent()).includes(b.email));
      await page.locator("#admin-new-phone-order").click();
      assert.equal(await page.locator("#admin-order-customer-email").inputValue(), b.email);
      assert.equal(await page.locator("#admin-order-customer-phone").inputValue(), b.phone);
      await page.keyboard.press("Escape");
      assert.deepEqual(submitted, []);
      const slowStarted = page.waitForRequest(req => req.url().endsWith("/customer-suggestions") && req.postDataJSON().prefix === "amel");
      await input.fill("amel");
      assert.equal(await summary.textContent(), "");
      await slowStarted;
      await input.fill("amine");
      await item.first().getByText(b.name).waitFor();
      releaseSlow();
      await input.press("Escape");
      await item.first().waitFor({ state: "hidden" });
      await input.fill("amel@");
      await item.first().waitFor();
      await input.press("ArrowDown");
      await input.press("Enter");
      const create = page.locator("#admin-new-phone-order");
      await create.waitFor();
      assert.deepEqual(selections, [b.id, a.id]);
      assert.equal(await input.inputValue(), a.email);
      assert.ok((await summary.textContent()).includes(a.phone));
      await create.click();
      const dialog = page.locator("dialog[open]");
      const phone = dialog.locator("[name=phone]");
      const email = dialog.locator("[name=email]");
      assert.equal(await phone.inputValue(), a.phone);
      assert.equal(await email.inputValue(), a.email);
      await dialog.locator("[name=offer]").selectOption("Netflix Premium 1 mois");
      await dialog.locator("[name=confirmed]").check();
      await email.fill("amine");
      assert.equal(await phone.inputValue(), "");
      assert.equal(await dialog.locator("[name=confirmed]").isChecked(), false);
      await dialog.locator("[role=option]").first().click();
      assert.equal(await phone.inputValue(), b.phone);
      assert.equal(await email.inputValue(), b.email);
      await phone.fill("0776");
      await dialog.locator("[role=option]").first().click();
      assert.equal(await email.inputValue(), a.email);
      await dialog.locator("[name=confirmed]").check();
      await dialog.locator("[type=submit]").click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(submitted, [{ customer_user_id: a.id, phone: a.phone, email: a.email, confirmed: true, offer: "Netflix Premium 1 mois", expected_amount: 600 }]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

for (const [lang, width] of [["fr", 1280], ["en", 320], ["ar", 320]]) {
  test(`Rattachement des commandes invitées · ${lang} · contrôle du destinataire et confirmation unique`, { timeout: 40000 }, async () => {
    const context = await browser.newContext({ viewport: { width, height: 850 } });
    try {
      await context.addInitScript(value => localStorage.setItem("aura_language", value), lang);
      const match = { phone: "+213555123456", email: "client@example.test",
        customer_user_id: "11111111-0000-4000-a000-000000000001", order_ids: ["ORD-123456", "ORD-654321"] };
      const sent = [];
      const errors = [];
      await context.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname === "/api/admin/all-orders" && url.searchParams.get("matches") === "1") {
          const guest_matches = sent.length ? [] : [match, { phone: "+213666123456", ambiguous: true }];
          return route.fulfill({ json: { orders: [], guest_matches, total: 0, total_pages: 1 } });
        }
        if (url.pathname === "/api/admin/link-guest-orders") {
          sent.push(request.postDataJSON());
          return route.fulfill({ json: { linked: 2 } });
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(9000);
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.origin + "/#admin");
      await page.locator("#admin-orders-tab").click();
      const list = page.locator("#admin-orders-list");
      const button = list.locator(".admin-link-guest");
      await button.waitFor();
      assert.equal(await button.count(), 1);
      assert.equal(sent.length, 0);
      assert.ok((await list.textContent()).includes(match.email));
      assert.ok((await list.textContent()).includes("+213666123456"));
      if (lang === "fr") assert.equal(await button.textContent(), "Rattacher les 2 commandes");
      await list.locator("summary").first().click();
      await list.getByText("ORD-123456").waitFor();
      assert.ok(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await button.click();
      await button.waitFor({state:"detached"});
      assert.deepEqual(sent, [{match, confirmed:true}]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
