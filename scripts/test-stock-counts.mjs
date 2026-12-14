// A07 : les compteurs du stock Netflix viennent de la base, la file
// « À nettoyer » est filtrée par le serveur, et seule la dernière vue demandée
// s'affiche. Données fictives ; l'API admin est simulée dans le navigateur.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const copy = {
  fr: { available: "40 disponible(s)", empty: "Aucun profil à nettoyer.", truncated: "seuls les 20 000 profils les plus récents" },
  en: { available: "40 available", empty: "No profiles to clean up.", truncated: "only the 20,000 most recent profiles" },
  ar: { available: "40 متاح", empty: "لا توجد ملفات بانتظار التنظيف.", truncated: "أحدث 20 000 ملف" },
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

const profile = (id, account, name, extra = {}) => ({
  id, service: "Netflix", account_email: account, profile_name: name, is_used: false, created_at: "2026-12-01T10:00:00Z", ...extra,
});
const queued = (id, account, name) => profile(id, account, name, {
  is_used: true, awaiting_cleanup: true, cleanup_order_id: `ORD-UI-${id.toUpperCase()}`, cleanup_requested_at: "2026-12-10T09:30:00Z",
});

// The page shows only part of the stock; counts cover all of it.
const allRows = [
  profile("free-1", "compte-a@example.test", "Profil A1"),
  queued("clean-a2", "compte-a@example.test", "Profil A2"),
];
const cleanupRows = [
  queued("clean-a2", "compte-a@example.test", "Profil A2"),
  queued("clean-a3", "compte-a@example.test", "Profil A3"),
  queued("clean-old", "compte-z@example.test", "Profil ancien"),
];
const counts = { total: 120, available: 40, cleanup: 7 };

async function openStock({ width = 390, language = "fr", answer }) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  await context.addInitScript(value => localStorage.setItem("aura_language", value), language);
  const requests = [];
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.origin) return route.abort();
    if (url.pathname === "/api/admin/all-orders") return route.fulfill({ json: { orders: [], total: 0, total_pages: 0 } });
    if (url.pathname === "/api/admin/inventory") {
      requests.push(url.search);
      return answer(route, url.searchParams.get("view") || "all");
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(server.origin + "/#admin");
  await page.waitForFunction(expected => document.documentElement.lang === expected && Boolean(document.body.dataset.route), language);
  await page.locator("#admin-stock-tab").click();
  await page.locator('[data-profile-id="free-1"]').waitFor({ state: "attached" });
  return { context, page, errors, requests };
}

const serverAnswer = (route, view) => route.fulfill({
  json: { view, counts, truncated: false, inventory: view === "cleanup" ? cleanupRows : allRows },
});

for (const [width, language] of [[320, "fr"], [320, "en"], [320, "ar"], [1440, "fr"]]) {
  test(`${width}px ${language} · compteurs de toute la base et file filtrée par le serveur`, { timeout: 30000 }, async () => {
    const { context, page, errors, requests } = await openStock({ width, language, answer: serverAnswer });
    try {
      assert.equal((await page.locator("#admin-stock-count").innerText()).trim(), copy[language].available);
      assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), new Intl.NumberFormat(language === "ar" ? "ar-DZ" : language).format(7));

      await page.locator('.admin-stock-filter[data-stock-filter="cleanup"]').click();
      await page.locator('[data-profile-id="clean-old"]').waitFor({ state: "attached" });
      // The dashboard already loads the full stock on opening; the filter
      // click asks the server for the cleanup queue only.
      assert.equal(requests.at(-1), "?view=cleanup");
      assert.ok(requests.slice(0, -1).every(search => search === ""), JSON.stringify(requests));
      // Every queued profile the server sent is shown, grouped by account.
      const groups = await page.locator("#admin-inventory-list article").evaluateAll(articles => articles.map(article =>
        [...article.querySelectorAll("[data-profile-id]")].map(row => row.dataset.profileId)));
      assert.deepEqual(groups.map(ids => ids.sort()), [["clean-a2", "clean-a3"], ["clean-old"]]);
      assert.equal(await page.locator('[data-profile-id="free-1"]').count(), 0);
      assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), new Intl.NumberFormat(language === "ar" ? "ar-DZ" : language).format(7));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test("390px · une API sans compteurs garde l'ancien calcul sur les lignes reçues", { timeout: 30000 }, async () => {
  const { context, page } = await openStock({ answer: route => route.fulfill({ json: { inventory: allRows } }) });
  try {
    assert.equal((await page.locator("#admin-stock-count").innerText()).trim(), "1 disponible(s)");
    assert.equal(await page.locator("#admin-stock-cleanup-count").innerText(), "1");
    // The old API ignores ?view: the cleanup view still filters locally.
    await page.locator('.admin-stock-filter[data-stock-filter="cleanup"]').click();
    await page.locator('[data-profile-id="free-1"]').waitFor({ state: "detached" });
    assert.equal(await page.locator('[data-profile-id="clean-a2"]').count(), 1);
  } finally {
    await context.close();
  }
});

test("390px · une réponse lente à un ancien clic ne remplace pas la vue demandée ensuite", { timeout: 30000 }, async () => {
  let releaseCleanup;
  const cleanupHeld = new Promise(resolve => { releaseCleanup = resolve; });
  const { context, page } = await openStock({
    answer: async (route, view) => {
      if (view === "cleanup") await cleanupHeld;
      return serverAnswer(route, view);
    },
  });
  try {
    await page.locator('.admin-stock-filter[data-stock-filter="cleanup"]').click();
    await page.locator('.admin-stock-filter[data-stock-filter="all"]').click();
    await page.waitForFunction(() => document.querySelector('.admin-stock-filter[data-stock-filter="all"]').getAttribute("aria-pressed") === "true");
    releaseCleanup();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-profile-id="free-1"]').count(), 1);
    assert.equal(await page.locator('[data-profile-id="clean-old"]').count(), 0);
  } finally {
    await context.close();
  }
});

for (const language of ["fr", "en", "ar"]) {
  test(`390px ${language} · une liste tronquée par le serveur est signalée`, { timeout: 30000 }, async () => {
    const { context, page } = await openStock({
      language,
      answer: (route, view) => route.fulfill({ json: { view, counts, truncated: true, inventory: allRows } }),
    });
    try {
      const warning = page.locator("[data-stock-truncated]");
      assert.ok((await warning.innerText()).includes(copy[language].truncated), await warning.innerText());
    } finally {
      await context.close();
    }
  });
}
