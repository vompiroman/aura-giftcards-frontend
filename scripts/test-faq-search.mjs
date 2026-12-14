// A06 : une recherche FAQ sans correspondance affiche et annonce un message,
// propose d'effacer la recherche et laisse le focus dans le champ.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const chrome = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" };
const noResult = {
  fr: "Aucune question trouvée.",
  en: "No questions found.",
  ar: "لم نجد أي سؤال.",
};
const clearLabel = { fr: "Effacer la recherche", en: "Clear search", ar: "مسح البحث" };
let server, browser;

before(async () => {
  server = await startInterfaceServer({ authenticated: false });
  browser = await chromium.launch(chrome);
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function openFaq({ width, language }) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  await context.addInitScript(({ language, origin }) => {
    if (location.origin === origin) localStorage.setItem("aura_language", language);
  }, { language, origin: server.origin });
  await context.route("**/*", route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const runtimeErrors = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));
  await page.goto(`${server.origin}/#faq`);
  await page.waitForFunction(expected => document.documentElement.lang === expected, language);
  await page.locator("#faq-search").waitFor({ state: "visible" });
  return { context, page, runtimeErrors };
}

const state = page => page.evaluate(() => ({
  visible: [...document.querySelectorAll(".faq-item")].filter(item => item.getClientRects().length).length,
  listShown: Boolean(document.getElementById("faq-list").getClientRects().length),
  emptyShown: Boolean(document.getElementById("faq-empty").getClientRects().length),
  emptyText: document.getElementById("faq-empty").innerText.trim(),
  status: document.getElementById("faq-status").textContent.trim(),
  focus: document.activeElement?.id || document.activeElement?.tagName,
  value: document.getElementById("faq-search").value,
}));

async function search(page, text) {
  await page.locator("#faq-search").focus();
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Backspace");
  if (text) await page.keyboard.type(text);
}

for (const [width, language] of [[320, "fr"], [390, "en"], [390, "ar"], [1440, "fr"]]) {
  test(`${width}px ${language} · recherche FAQ avec zéro, un et plusieurs résultats`, { timeout: 20000 }, async () => {
    const { context, page, runtimeErrors } = await openFaq({ width, language });
    try {
      const total = (await state(page)).visible;
      assert.ok(total > 3);

      await search(page, "zzqxw");
      let current = await state(page);
      assert.equal(current.visible, 0);
      assert.equal(current.listShown, false, "la liste vide ne reste pas affichée");
      assert.equal(current.emptyShown, true);
      assert.ok(current.emptyText.includes(noResult[language]), current.emptyText);
      assert.equal(current.focus, "faq-search");
      // Announced once typing pauses, in the page language.
      await page.waitForFunction(() => document.getElementById("faq-status").textContent.trim() !== "");
      assert.equal((await state(page)).status, noResult[language]);

      await search(page, "remboursement");
      current = await state(page);
      assert.equal(current.visible, 1);
      assert.equal(current.emptyShown, false);
      await page.waitForFunction(() => document.getElementById("faq-status").textContent.trim() === "");

      await search(page, "netflix");
      current = await state(page);
      assert.ok(current.visible > 1);
      assert.equal(current.emptyShown, false);

      // Clearing from the keyboard restores every question and the focus.
      await search(page, "zzqxw");
      await page.locator("#faq-clear").focus();
      assert.equal(await page.locator("#faq-clear").innerText(), clearLabel[language]);
      await page.keyboard.press("Enter");
      current = await state(page);
      assert.deepEqual([current.visible, current.emptyShown, current.listShown, current.value, current.focus], [total, false, true, "", "faq-search"]);

      // A category button filters without the empty state.
      await page.locator(".faq-category[data-filter='paiement']").first().click();
      current = await state(page);
      assert.ok(current.visible >= 1);
      assert.equal(current.emptyShown, false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.deepEqual(runtimeErrors, []);
    } finally {
      await context.close();
    }
  });
}

test("1440px · le message suit le changement de langue et le filtre reste utilisable au clavier", { timeout: 20000 }, async () => {
  const { context, page } = await openFaq({ width: 1440, language: "fr" });
  try {
    await search(page, "zzqxw");
    assert.ok((await state(page)).emptyText.includes(noResult.fr));

    for (const language of ["en", "ar"]) {
      await page.locator("[data-language-menu]:visible .language-menu-trigger").click();
      await page.locator(`[data-language-menu]:visible [data-language-option="${language}"]`).click();
      await page.waitForFunction(expected => document.documentElement.lang === expected, language);
      await page.waitForFunction(expected => document.getElementById("faq-empty").innerText.includes(expected), noResult[language]);

      await search(page, "netflix");
      assert.ok((await state(page)).visible > 1);
      await search(page, "zzqxw");
      const current = await state(page);
      assert.equal(current.emptyShown, true);
      assert.equal(current.focus, "faq-search");
      await page.waitForFunction(expected => document.getElementById("faq-status").textContent.trim() === expected, noResult[language]);
    }
  } finally {
    await context.close();
  }
});
