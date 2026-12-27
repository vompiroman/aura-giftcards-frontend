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

const orderId = "ORD-11111111-2222-4333-8444-555555555555";
const order = {
  order_id: orderId, status: "active", payment_status: "paid", amount: 600, created_at: "2026-11-27T10:00:00Z",
  expires_at: new Date(Date.now() + 2 * 86_400_000).toISOString(), items: [{ name: "Netflix Premium 1 mois", quantity: 1 }],
  renewal_offer: { eligible: true, discount_percent: 10, subtotal: 600, discount_amount: 60, total: 540 },
};
const copy = {
  fr: { skip: "Renouveler sans laisser d’avis", send: "Envoyer et renouveler", thanks: "Merci ! Ton avis sera publié après vérification.", verified: "Achat vérifié", stars: "4 étoiles sur 5" },
  en: { skip: "Renew without leaving a review", send: "Send and renew", thanks: "Thank you! Your review will be published once checked.", verified: "Verified purchase", stars: "4 out of 5 stars" },
  ar: { skip: "التجديد بدون ترك رأي", send: "إرسال وتجديد", thanks: "شكرًا! سيُنشر رأيك بعد مراجعته.", verified: "شراء موثّق", stars: "4 من 5 نجوم" },
};

async function open(lang, { hash = "", width = 390, reviews = [], canReview = true, post } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 780 }, reducedMotion: "reduce" });
  await context.addInitScript(value => localStorage.setItem("aura_language", value), lang);
  const state = { posts: [], patches: [], canReview, errors: [] };
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (url.origin !== server.origin) return route.abort();
    if (url.pathname === "/api/my-orders") return route.fulfill({ json: { orders: [order] } });
    if (url.pathname === "/api/reviews/eligibility") return route.fulfill({ json: { can_review: state.canReview } });
    if (url.pathname === "/api/reviews" && method === "POST") {
      state.posts.push(route.request().postDataJSON());
      const answer = post?.(state.posts.length);
      if (!answer) state.canReview = false;
      return route.fulfill(answer || { status: 201, json: { success: true } });
    }
    if (url.pathname === "/api/reviews") return route.fulfill({ json: { reviews } });
    if (url.pathname === "/api/admin/reviews") return route.fulfill({ json: { reviews } });
    if (url.pathname.startsWith("/api/admin/reviews/")) {
      const { status } = route.request().postDataJSON();
      const id = url.pathname.split("/").at(-1);
      state.patches.push({ id, status });
      Object.assign(reviews.find(review => review.id === id), { status });
      return route.fulfill({ json: { review: { id, status } } });
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => state.errors.push(error.message));
  await page.goto(server.origin + "/" + hash);
  await page.waitForFunction(value => document.documentElement.lang === value && Boolean(document.body.dataset.route), lang);
  return { page, state, close: () => context.close() };
}
const route = page => page.evaluate(() => document.body.dataset.route);

for (const lang of ["fr", "en", "ar"]) for (const width of [320, 1280]) {
  test(`renouvellement · ${lang} · ${width}px · avis envoyé puis panier avec remise`, { timeout: 40000 }, async () => {
    const { page, state, close } = await open(lang, { hash: "#order", width, post: count => count === 1 && { status: 503, json: { error: "Impossible d’enregistrer ton avis pour le moment." } } });
    try {
      await page.locator(".leave-review").waitFor();
      await page.locator(".renew-order").click();
      const dialog = page.locator("#review-dialog[open]");
      await dialog.waitFor();
      assert.equal(await route(page), "order");
      const box = await dialog.evaluate(node => ({ fits: node.scrollWidth <= node.clientWidth + 1, left: node.getBoundingClientRect().left, right: innerWidth - node.getBoundingClientRect().right,
        small: [...node.querySelectorAll("button, .review-stars label")].filter(el => el.getClientRects().length && Math.min(el.getBoundingClientRect().height, el.getBoundingClientRect().width) < 44).length }));
      assert.ok(box.fits && box.left >= 0 && box.right >= 0, JSON.stringify(box));
      assert.equal(box.small, 0);
      const send = dialog.getByRole("button", { name: copy[lang].send, exact: true });
      await send.click();
      await dialog.locator("[role=alert]:not(:empty)").waitFor();
      assert.equal(state.posts.length, 0);
      // The stars are a native radio group: arrows and labels both work.
      await dialog.locator("input[name=rating][value='3']").focus();
      await page.keyboard.press("Space");
      await dialog.locator("label:has(input[value='4'])").click();
      // Wait for the settled colors: a transition runs even with reduced motion.
      await page.waitForFunction(() => {
        const colors = [...document.querySelectorAll(".review-stars label")].map(label => getComputedStyle(label).color);
        return new Set(colors.slice(0, 4)).size === 1 && colors[3] !== colors[4];
      });
      await dialog.locator("textarea").fill("  Livré vite <b>merci</b>  ");
      await send.click();
      await page.waitForFunction(() => document.querySelector("#review-dialog [role=alert]").textContent && !document.querySelector("#review-dialog [type=submit]").disabled);
      assert.equal(await dialog.locator("textarea").inputValue(), "  Livré vite <b>merci</b>  ");
      await send.click();
      await page.waitForFunction(() => document.body.dataset.route === "cart");
      assert.deepEqual(state.posts.at(-1), { order_id: orderId, rating: 4, comment: "Livré vite <b>merci</b>" });
      assert.equal(state.posts.length, 2);
      await page.getByText(copy[lang].thanks, { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => sessionStorage.getItem("aura_checkout_renewal_order_id")), orderId);
      assert.deepEqual(state.errors, []);
    } finally { await close(); }
  });
}

for (const way of ["button", "escape", "close"]) {
  test(`renouvellement · refus par ${way} · l’achat continue et la question n’est posée qu’une fois`, { timeout: 30000 }, async () => {
    const { page, state, close } = await open("fr", { hash: "#order" });
    try {
      await page.locator(".leave-review").waitFor();
      await page.locator(".renew-order").click();
      const dialog = page.locator("#review-dialog[open]");
      await dialog.waitFor();
      if (way === "escape") await page.keyboard.press("Escape");
      else if (way === "close") await dialog.locator("[data-review-close]").click();
      else await dialog.getByRole("button", { name: copy.fr.skip, exact: true }).click();
      await page.waitForFunction(() => document.body.dataset.route === "cart");
      await page.evaluate(() => { location.hash = "#order"; });
      await page.locator(".leave-review").waitFor();
      await page.locator(".renew-order").click();
      await page.waitForFunction(() => document.body.dataset.route === "cart");
      assert.equal(await page.locator("#review-dialog[open]").count(), 0);
      assert.equal(state.posts.length, 0);
    } finally { await close(); }
  });
}

test("renouvellement · aucun avis demandé à qui en a déjà laissé un", { timeout: 30000 }, async () => {
  const { page, close } = await open("fr", { hash: "#order", canReview: false });
  try {
    const checked = page.waitForResponse("**/api/reviews/eligibility");
    await page.reload();
    await checked;
    assert.equal(await page.locator(".leave-review:visible").count(), 0);
    await page.locator(".renew-order").click();
    await page.waitForFunction(() => document.body.dataset.route === "cart");
  } finally { await close(); }
});

test("Mes commandes · avis laissé sans renouveler, annulable", { timeout: 30000 }, async () => {
  const { page, state, close } = await open("fr", { hash: "#order" });
  try {
    await page.locator(".leave-review").click();
    await page.locator("#review-dialog").getByRole("button", { name: "Annuler", exact: true }).click();
    await page.locator(".leave-review").click();
    const dialog = page.locator("#review-dialog[open]");
    await dialog.locator("label:has(input[value='5'])").click();
    await dialog.locator("textarea").fill("Parfait");
    await dialog.getByRole("button", { name: "Envoyer mon avis", exact: true }).click();
    await page.getByText(copy.fr.thanks, { exact: true }).waitFor();
    assert.equal(await route(page), "order");
    assert.equal(await page.locator(".leave-review:visible").count(), 0);
    assert.equal(state.posts.length, 1);
  } finally { await close(); }
});

const published = [
  { id: "a", display_name: "Amine", rating: 4, comment: "Livré vite <img src=x onerror=alert(1)>", service: "netflix", created_at: "2026-12-20T10:00:00Z", status: "approved", order_id: orderId },
  { id: "b", display_name: "ليلى", rating: 5, comment: "خدمة ممتازة " + "م".repeat(200), service: "spotify", created_at: "2026-12-21T10:00:00Z", status: "pending", order_id: orderId },
];

for (const lang of ["fr", "en", "ar"]) for (const width of [320, 1280]) {
  test(`accueil · ${lang} · ${width}px · avis publiés lisibles et sans code exécuté`, { timeout: 30000 }, async () => {
    const { page, state, close } = await open(lang, { width, reviews: structuredClone(published) });
    try {
      await page.locator("#trust-title").scrollIntoViewIfNeeded();
      const section = page.locator("#home-reviews");
      await section.locator("article").first().waitFor();
      assert.equal(await section.locator("article").count(), 2);
      assert.equal(await section.locator("article img[src=x]").count(), 0);
      assert.ok((await section.textContent()).includes("<img src=x onerror=alert(1)>"));
      assert.equal(await section.getByText(copy[lang].verified, { exact: true }).count(), 2);
      assert.equal(await section.getByRole("img", { name: copy[lang].stars, exact: true }).count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await section.locator("article").evaluateAll(cards => cards.every(card => card.scrollWidth <= card.clientWidth + 1)));
      assert.deepEqual(state.errors, []);
    } finally { await close(); }
  });
}

test("accueil · la section reste cachée sans avis publié", { timeout: 30000 }, async () => {
  const { page, close } = await open("fr");
  try {
    const loaded = page.waitForResponse("**/api/reviews");
    await page.locator("#trust-title").scrollIntoViewIfNeeded();
    await loaded;
    assert.equal(await page.locator("#home-reviews").isVisible(), false);
  } finally { await close(); }
});

for (const [lang, publish, remove] of [["fr", "Publier", "Retirer du site"], ["en", "Publish", "Remove from site"], ["ar", "نشر", "إزالة من الموقع"]]) {
  test(`administration · ${lang} · avis à valider d’abord, publié puis retiré`, { timeout: 30000 }, async () => {
    const { page, state, close } = await open(lang, { hash: "#admin", width: lang === "fr" ? 1280 : 320, reviews: structuredClone(published) });
    try {
      const tab = page.locator("#admin-reviews-tab");
      await tab.waitFor();
      await page.waitForFunction(() => document.querySelector("#admin-reviews-pending").textContent === "1");
      await tab.click();
      const cards = page.locator("#admin-reviews-list article");
      await cards.first().waitFor();
      assert.ok((await cards.first().textContent()).includes("ليلى"));
      await cards.first().getByRole("button", { name: publish, exact: true }).click();
      await page.waitForFunction(() => document.querySelector("#admin-reviews-pending").classList.contains("hidden"));
      assert.deepEqual(state.patches, [{ id: "b", status: "approved" }]);
      await cards.first().getByRole("button", { name: remove, exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll("#admin-reviews-list [data-review-status=rejected]").length === 1);
      assert.equal(state.patches.length, 2);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(state.errors, []);
    } finally { await close(); }
  });
}
