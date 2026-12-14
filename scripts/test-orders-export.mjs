// Reste de A02 : l'export Excel des commandes est global (sans les filtres
// affichés) et plafonné à 10 000 commandes ; l'interface doit le dire.
// Données fictives ; l'API admin est simulée dans le navigateur.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const copy = {
  fr: { button: "Exporter toutes les commandes (Excel)", scope: ["sans les filtres", "10 000"], truncated: "10 000 commandes les plus récentes", ready: "Le fichier Excel est prêt" },
  en: { button: "Export all orders (Excel)", scope: ["without the filters", "10,000"], truncated: "10,000 most recent orders", ready: "The Excel file is ready" },
  ar: { button: "تصدير كل الطلبات (Excel)", scope: ["دون الفلاتر", "10 000"], truncated: "أحدث 10 000 طلب", ready: "ملف Excel جاهز" },
};

let browser, server;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  server = await startInterfaceServer();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function openOrders({ width, language, truncated }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
  await context.addInitScript(value => localStorage.setItem("aura_language", value), language);
  const exports = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.origin) return route.abort();
    if (url.pathname === "/api/admin/all-orders") return route.fulfill({ json: { orders: [], total: 0, total_pages: 0 } });
    if (url.pathname === "/api/admin/orders-export.csv") {
      exports.push(url.search);
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/csv; charset=utf-8", ...(truncated ? { "x-export-truncated": "true" } : {}) },
        body: "﻿Commande;E-mail\r\nORD-UI-EXPORT-01;client@example.test",
      });
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(server.origin + "/#admin");
  await page.waitForFunction(expected => document.documentElement.lang === expected && Boolean(document.body.dataset.route), language);
  await page.locator("#admin-orders-tab").click();
  await page.locator("#admin-orders-export").waitFor();
  return { context, page, errors, exports };
}

for (const [width, language] of [[320, "fr"], [320, "en"], [320, "ar"], [1440, "fr"]]) {
  test(`${width}px ${language} · le bouton dit que l’export prend toutes les commandes, jusqu’à 10 000`, { timeout: 30000 }, async () => {
    const { context, page, errors, exports } = await openOrders({ width, language, truncated: false });
    try {
      const button = page.locator("#admin-orders-export");
      assert.equal((await button.innerText()).trim(), copy[language].button);
      // The scope is part of the button's accessible description.
      const describedBy = await button.getAttribute("aria-describedby");
      assert.ok(describedBy, "aria-describedby");
      const note = page.locator(`#${describedBy}`);
      assert.ok(await note.isVisible());
      const noteText = await note.innerText();
      for (const expected of copy[language].scope) assert.ok(noteText.includes(expected), `${expected} in ${noteText}`);

      // Fits at 320 px: no clipped button or note.
      for (const locator of [button, note]) {
        const box = await locator.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);

      // A service filter on screen does not narrow the export.
      await page.locator("#admin-order-service").selectOption({ index: 1 });
      const download = page.waitForEvent("download");
      await button.click();
      await download;
      await page.locator("#toast-message", { hasText: copy[language].ready }).waitFor();
      assert.deepEqual(exports, [""]);
      assert.equal((await page.locator("#admin-orders-export-status").innerText()).trim(), "");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

for (const language of ["fr", "en", "ar"]) {
  test(`390px ${language} · un export tronqué est signalé et le message reste affiché`, { timeout: 30000 }, async () => {
    const { context, page } = await openOrders({ width: 390, language, truncated: true });
    try {
      const download = page.waitForEvent("download");
      await page.locator("#admin-orders-export").click();
      await download;
      const status = page.locator("#admin-orders-export-status");
      await status.filter({ hasText: copy[language].truncated }).waitFor();
      // Announced once, by the toast; the persistent copy is not a second live region.
      assert.equal(await page.locator(`[role="status"]:has-text("${copy[language].truncated}"), [aria-live]:has-text("${copy[language].truncated}")`).count(), 1);
      assert.equal(await status.getAttribute("role"), null);
      await page.waitForTimeout(4500);
      assert.ok((await status.innerText()).includes(copy[language].truncated), "the warning outlives the toast");
    } finally {
      await context.close();
    }
  });
}
