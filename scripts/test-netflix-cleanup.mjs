import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

// Fictitious data only: the API is simulated in the browser context.
const account = "aurastream07@example.test";
const cancelledOrder = "ORD-UI-CANCEL-07";
const cancelledAt = "2026-12-10T09:30:00Z";

const copy = {
  fr: {
    filter: "À nettoyer", all: "Tous les profils", button: "Nettoyage terminé — remettre en stock",
    order: "Commande annulée", empty: "Aucun profil à nettoyer.", restocked: "Profil remis en stock",
    cancelConfirm: "Annuler cette commande ?", cancelled: "Commande annulée. Profils Netflix à nettoyer",
    already: "Ce profil a déjà été remis en stock.",
  },
  en: {
    filter: "To clean up", all: "All profiles", button: "Cleanup done — return to stock",
    order: "Cancelled order", empty: "No profiles to clean up.", restocked: "Profile returned to stock",
    cancelConfirm: "Cancel this order?", cancelled: "Order cancelled. Netflix profiles to clean up",
    already: "This profile has already been returned to stock.",
  },
  ar: {
    filter: "بانتظار التنظيف", all: "كل الملفات", button: "اكتمل التنظيف — إعادة إلى المخزون",
    order: "الطلب الملغى", empty: "لا توجد ملفات بانتظار التنظيف.", restocked: "أُعيد الملف إلى المخزون",
    cancelConfirm: "إلغاء هذا الطلب؟", cancelled: "أُلغي الطلب. ملفات Netflix بانتظار التنظيف",
    already: "أُعيد هذا الملف إلى المخزون مسبقًا.",
  },
};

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

function simulatedApi() {
  const state = {
    inventory: [
      { id: "stock-available", service: "Netflix", account_email: account, profile_name: "Profil 1", is_used: false, created_at: "2026-12-01T10:00:00Z" },
      { id: "stock-cleanup", service: "Netflix", account_email: account, profile_name: "Profil 2", is_used: true,
        assigned_order_id: null, awaiting_cleanup: true, cleanup_order_id: cancelledOrder, cleanup_requested_at: cancelledAt, created_at: "2026-12-01T10:00:00Z" },
    ],
    orders: [{ order_id: "ORD-UI-ACTIVE-08", assigned_email: "client@example.test", status: "active", payment_status: "paid", amount: 600,
      created_at: "2026-12-05T10:00:00Z", items: [{ name: "Netflix Premium 1 mois", quantity: 1, price: 600 }] }],
    restocks: [], cancellations: [],
  };
  return {
    state,
    async handle(route) {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/admin/inventory") return route.fulfill({ json: { inventory: state.inventory } });
      if (pathname === "/api/admin/all-orders") return route.fulfill({ json: { orders: state.orders, total: state.orders.length, total_pages: 1 } });
      if (pathname === "/api/admin/inventory/stock-cleanup/restock" && request.method() === "POST") {
        state.restocks.push(request.postDataJSON());
        const item = state.inventory.find(entry => entry.id === "stock-cleanup");
        if (!item.awaiting_cleanup) {
          return route.fulfill({ status: 409, json: { code: "already_restocked", error: "Ce profil a déjà été remis en stock." } });
        }
        Object.assign(item, { is_used: false, awaiting_cleanup: false, cleanup_order_id: null, cleanup_requested_at: null });
        return route.fulfill({ json: { success: true, stock_reconciliation: { fulfilled: 0 } } });
      }
      if (pathname === "/api/admin/update-order-status" && request.method() === "POST") {
        state.cancellations.push(request.postDataJSON());
        state.orders[0].status = "cancelled";
        return route.fulfill({ json: { success: true, status: "cancelled", cleanup_profiles: 1, preserved_profiles: 0 } });
      }
      return route.continue();
    },
  };
}

for (const width of [390, 1440]) {
  for (const [language, text] of Object.entries(copy)) {
    test(`${width} px / ${language} — commande annulée, profil à nettoyer puis remis en stock`, { timeout: 30000 }, async () => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "fr-FR" });
      await context.addInitScript(value => localStorage.setItem("aura_language", value), language);
      const api = simulatedApi();
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.origin) return route.abort();
        return url.pathname.startsWith("/api/") ? api.handle(route) : route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      const dialogs = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("dialog", dialog => { dialogs.push(dialog.message()); void dialog.accept(); });
      try {
        await page.goto(server.origin + "/#admin");
        await page.waitForFunction(() => Boolean(document.body.dataset.route));

        // Administration → Commandes: cancel a paid Netflix order.
        await page.locator("#admin-orders-tab").click();
        await page.locator('.admin-order-status-select[data-order-id="ORD-UI-ACTIVE-08"]').selectOption("cancelled");
        await page.locator("#toast-message", { hasText: text.cancelled }).waitFor();
        assert.ok(dialogs[0].startsWith(text.cancelConfirm), dialogs[0]);
        assert.deepEqual(api.state.cancellations, [{ order_id: "ORD-UI-ACTIVE-08", status: "cancelled" }]);

        // Administration → Stock Netflix: the cleanup view keeps the account grouping.
        await page.locator("#admin-stock-tab").click();
        const cleanupFilter = page.locator('.admin-stock-filter[data-stock-filter="cleanup"]');
        assert.match(await cleanupFilter.innerText(), new RegExp(text.filter));
        await cleanupFilter.click();
        assert.equal(await cleanupFilter.getAttribute("aria-pressed"), "true");
        const row = page.locator('[data-profile-id="stock-cleanup"]');
        await row.waitFor();
        assert.equal(await page.locator('[data-profile-id="stock-available"]').count(), 0);
        const panel = page.locator("#admin-inventory-list");
        assert.match(await panel.innerText(), new RegExp(account.replace(/\./g, "\\.")));
        const rowText = await row.innerText();
        for (const expected of ["Profil 2", text.filter, text.order, cancelledOrder]) assert.ok(rowText.includes(expected), `${expected} in ${rowText}`);
        const restock = row.locator(".admin-restock-stock");
        assert.equal((await restock.innerText()).trim(), text.button);
        const box = await restock.boundingBox();
        assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width, "the button must fit the viewport and stay tappable");

        // A double click sends one confirmation; the dialog names account and profile.
        await restock.dblclick();
        await page.locator("#toast-message", { hasText: text.restocked }).waitFor();
        assert.equal(api.state.restocks.length, 1);
        assert.deepEqual(api.state.restocks[0], { confirm_cleaned: true });
        const confirmation = dialogs.at(-1);
        assert.ok(confirmation.includes(account) && confirmation.includes("Profil 2"), confirmation);
        await page.locator("#admin-inventory-list", { hasText: text.empty }).waitFor();
        assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), "0");

        await page.locator('.admin-stock-filter[data-stock-filter="all"]').click();
        await page.locator('[data-profile-id="stock-cleanup"]').waitFor({ state: "attached" });
        assert.equal(await page.locator('[data-profile-id="stock-cleanup"] .admin-restock-stock').count(), 0);
        if (process.env.SCREENSHOT_DIR) {
          await cleanupFilter.click();
          await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/after-${language}-${width}.png` });
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
}
