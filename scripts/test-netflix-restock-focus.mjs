// A05 : après « Nettoyage terminé — remettre en stock », le focus ne retombe
// pas sur BODY. Données fictives ; l'API est simulée dans le navigateur.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const copy = {
  fr: { empty: "Aucun profil à nettoyer.", restocked: "Profil remis en stock", failed: "Remise en stock momentanément impossible." },
  en: { empty: "No profiles to clean up.", restocked: "Profile returned to stock" },
  ar: { empty: "لا توجد ملفات بانتظار التنظيف.", restocked: "أُعيد الملف إلى المخزون" },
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

const cleanupProfile = (id, account, name) => ({
  id, service: "Netflix", account_email: account, profile_name: name, is_used: true, assigned_order_id: null,
  awaiting_cleanup: true, cleanup_order_id: `ORD-UI-${id.toUpperCase()}`, cleanup_requested_at: "2026-12-10T09:30:00Z",
  created_at: "2026-12-01T10:00:00Z",
});

function simulatedApi({ failOnce = new Set() } = {}) {
  const state = {
    inventory: [
      { id: "stock-free", service: "Netflix", account_email: "compte-a@example.test", profile_name: "Profil libre", is_used: false, created_at: "2026-12-01T10:00:00Z" },
      cleanupProfile("clean-a1", "compte-a@example.test", "Profil A1"),
      cleanupProfile("clean-a2", "compte-a@example.test", "Profil A2"),
      cleanupProfile("clean-b1", "compte-b@example.test", "Profil B1"),
    ],
    restocks: [],
  };
  return {
    state,
    async handle(route) {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/admin/inventory") return route.fulfill({ json: { inventory: state.inventory } });
      if (pathname === "/api/admin/all-orders") return route.fulfill({ json: { orders: [], total: 0, total_pages: 0 } });
      const match = /^\/api\/admin\/inventory\/([^/]+)\/restock$/.exec(pathname);
      if (match && request.method() === "POST") {
        const id = decodeURIComponent(match[1]);
        state.restocks.push(id);
        if (failOnce.delete(id)) return route.fulfill({ status: 503, json: { error: copy.fr.failed } });
        const item = state.inventory.find(entry => entry.id === id);
        Object.assign(item, { is_used: false, awaiting_cleanup: false, cleanup_order_id: null, cleanup_requested_at: null });
        return route.fulfill({ json: { success: true, stock_reconciliation: { fulfilled: 0 } } });
      }
      return route.continue();
    },
  };
}

async function openStock({ width, language, api }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "fr-FR" });
  await context.addInitScript(value => localStorage.setItem("aura_language", value), language);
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
  await page.goto(server.origin + "/#admin");
  await page.waitForFunction(expected => document.documentElement.lang === expected && Boolean(document.body.dataset.route), language);
  await page.locator("#admin-stock-tab").click();
  await page.locator('.admin-restock-stock[data-stock-id="clean-a1"]').waitFor({ state: "attached" });
  return { context, page, errors, dialogs };
}

const focused = page => page.evaluate(() => {
  const element = document.activeElement;
  return element?.dataset?.stockId || (element?.hasAttribute?.("data-stock-empty") ? "empty" : element?.dataset?.stockFilter ? `filter:${element.dataset.stockFilter}` : element?.tagName);
});

async function showCleanupQueue(page) {
  await page.locator('.admin-stock-filter[data-stock-filter="cleanup"]').click();
  await page.locator('[data-profile-id="stock-free"]').waitFor({ state: "detached" });
}

async function restockWithKeyboard(page, id) {
  await page.locator(`.admin-restock-stock[data-stock-id="${id}"]`).focus();
  const answered = page.waitForResponse(response => response.url().endsWith(`/admin/inventory/${id}/restock`));
  await page.keyboard.press("Enter");
  await answered;
  // The list reloads, then focus is placed.
  await page.waitForFunction(() => !document.querySelector(".admin-restock-stock:disabled") && document.activeElement !== document.body);
}

for (const [width, language] of [[320, "fr"], [320, "en"], [320, "ar"], [1440, "fr"]]) {
  test(`${width}px ${language} · le focus suit la file « À nettoyer » jusqu'à l'état vide`, { timeout: 30000 }, async () => {
    const api = simulatedApi();
    const { context, page, errors, dialogs } = await openStock({ width, language, api });
    try {
      await showCleanupQueue(page);

      await restockWithKeyboard(page, "clean-a1");
      assert.equal(await focused(page), "clean-a2");
      assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), "2");
      assert.ok((await page.locator("#toast-message").innerText()).includes(copy[language].restocked));

      // The last row of the queue: focus moves back to the previous profile.
      await restockWithKeyboard(page, "clean-b1");
      assert.equal(await focused(page), "clean-a2");

      // Queue emptied: focus lands on the empty state, announced once by the toast.
      await restockWithKeyboard(page, "clean-a2");
      assert.equal(await focused(page), "empty");
      assert.equal((await page.locator("[data-stock-empty]").innerText()).trim(), copy[language].empty);
      assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), "0");
      assert.equal(await page.locator('[role="status"]:has-text("' + copy[language].restocked + '"), [aria-live]:has-text("' + copy[language].restocked + '")').count(), 1);

      assert.deepEqual(api.state.restocks, ["clean-a1", "clean-b1", "clean-a2"]);
      assert.equal(dialogs.length, 3, "each restock keeps its manual confirmation");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test("390px · vue « Tous les profils » : le dernier profil nettoyé rend le focus au filtre", { timeout: 30000 }, async () => {
  const api = simulatedApi();
  api.state.inventory.splice(2, 2);
  const { context, page } = await openStock({ width: 390, language: "fr", api });
  try {
    const toggle = page.locator(".admin-toggle-stock-profiles").first();
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await restockWithKeyboard(page, "clean-a1");
    assert.equal(await focused(page), "filter:cleanup");
    assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), "0");
  } finally {
    await context.close();
  }
});

test("390px · après un échec de l'API, le focus revient sur le même bouton et la reprise fonctionne", { timeout: 30000 }, async () => {
  const api = simulatedApi({ failOnce: new Set(["clean-a1"]) });
  const { context, page } = await openStock({ width: 390, language: "fr", api });
  try {
    await showCleanupQueue(page);
    await restockWithKeyboard(page, "clean-a1");
    assert.equal(await focused(page), "clean-a1");
    assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), "3");
    assert.ok((await page.locator("#toast-message").innerText()).includes(copy.fr.failed));

    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("admin-stock-cleanup-count").textContent === "2");
    await page.waitForFunction(() => document.activeElement?.dataset?.stockId === "clean-a2");
    assert.deepEqual(api.state.restocks, ["clean-a1", "clean-a1"]);
  } finally {
    await context.close();
  }
});

test("390px · une double validation au clavier n'envoie qu'une remise en stock et un refus garde le focus", { timeout: 30000 }, async () => {
  const api = simulatedApi();
  const { context, page, dialogs } = await openStock({ width: 390, language: "fr", api });
  try {
    await showCleanupQueue(page);
    const button = page.locator('.admin-restock-stock[data-stock-id="clean-a1"]');
    await button.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.dataset?.stockId === "clean-a2");
    assert.deepEqual(api.state.restocks, ["clean-a1"]);

    // Declining the confirmation sends nothing and leaves focus in place.
    page.removeAllListeners("dialog");
    page.on("dialog", dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    assert.deepEqual(api.state.restocks, ["clean-a1"]);
    assert.equal(await focused(page), "clean-a2");
  } finally {
    await context.close();
  }
});
