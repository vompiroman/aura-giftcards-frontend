// A03 : le premier écran de l'accueil tient dans la largeur disponible.
// Le contrôle de scrollWidth seul ne voit pas ce défaut : la section masque
// le dépassement de sa grille, si bien que la page ne défile pas alors que
// les boutons et les cartes sont rognés.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const chrome = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" };
const evidenceDir = process.env.AURA_TEST_EVIDENCE_DIR;
let server, browser;

before(async () => {
  server = await startInterfaceServer({ authenticated: false });
  browser = await chromium.launch(chrome);
  if (evidenceDir) await mkdir(evidenceDir, { recursive: true });
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function openHome({ width, language, zoom = 1 }) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  await context.addInitScript(({ language, origin }) => {
    if (location.origin === origin) localStorage.setItem("aura_language", language);
  }, { language, origin: server.origin });
  await context.route("**/*", route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const runtimeErrors = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));
  await page.goto(`${server.origin}/`);
  await page.waitForFunction(expected => document.documentElement.lang === expected, language);
  if (zoom !== 1) await page.evaluate(value => { document.documentElement.style.zoom = String(value); }, zoom);
  return { context, page, runtimeErrors };
}

// Every element of the first screen stays inside the viewport and inside the
// card or button that holds it.
function heroGeometry() {
  const hero = document.querySelector("#view-home .hero-grid");
  const viewport = document.documentElement.clientWidth;
  const ctas = [...hero.querySelectorAll("button.route-link")];
  const cards = [...hero.querySelectorAll("article")];
  const outside = (rect, left, right) => Math.max(0, rect.right - right, left - rect.left);
  const escapes = [];
  for (const element of hero.querySelectorAll("*")) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || element.closest("[aria-hidden='true']")) continue;
    const viewportOverflow = outside(rect, 0, viewport);
    const holder = element.parentElement.closest("article, button");
    const holderRect = holder?.getBoundingClientRect();
    const holderOverflow = holderRect ? outside(rect, holderRect.left, holderRect.right) : 0;
    if (viewportOverflow > 0.5 || holderOverflow > 0.5) {
      escapes.push(`${element.tagName} « ${element.textContent.trim().slice(0, 30)} » (${Math.round(Math.max(viewportOverflow, holderOverflow))} px)`);
    }
  }
  return {
    scrollWidth: document.documentElement.scrollWidth,
    viewport,
    ctas: ctas.map(cta => ({ text: cta.textContent.trim(), left: cta.getBoundingClientRect().left, right: cta.getBoundingClientRect().right })),
    cards: cards.length,
    escapes,
  };
}

for (const width of [320, 390, 1440]) for (const language of ["fr", "en", "ar"]) {
  test(`${width}px ${language} · les boutons et les cartes de l'accueil restent entiers`, { timeout: 20000 }, async () => {
    const { context, page, runtimeErrors } = await openHome({ width, language });
    try {
      const geometry = await page.evaluate(heroGeometry);
      assert.equal(geometry.scrollWidth, geometry.viewport);
      assert.equal(geometry.ctas.length, 2);
      assert.equal(geometry.cards, 3);
      for (const cta of geometry.ctas) {
        assert.ok(cta.left >= 0 && cta.right <= geometry.viewport + 0.5, `${cta.text} : ${cta.left}–${cta.right} pour ${geometry.viewport} px`);
      }
      assert.deepEqual(geometry.escapes, []);
      if (evidenceDir && width === 320) {
        await page.locator("#view-home .hero-grid").screenshot({ path: join(evidenceDir, `accueil-320-${language}.png`) });
      }
      assert.deepEqual(runtimeErrors, []);
    } finally {
      await context.close();
    }
  });
}

test("zoom 200 % sur 640 px · l'accueil se réorganise sans rognage", { timeout: 20000 }, async () => {
  for (const language of ["fr", "en", "ar"]) {
    const { context, page } = await openHome({ width: 640, language, zoom: 2 });
    try {
      const geometry = await page.evaluate(heroGeometry);
      assert.deepEqual(geometry.escapes, [], language);
    } finally {
      await context.close();
    }
  }
});

test("320px · un libellé plus long revient à la ligne dans le bouton", { timeout: 20000 }, async () => {
  const { context, page } = await openHome({ width: 320, language: "fr" });
  try {
    await page.evaluate(() => {
      const [primary, secondary] = document.querySelectorAll("#view-home .hero-grid button.route-link");
      primary.firstChild.textContent = "Voir toutes les offres d’abonnement disponibles aujourd’hui ";
      secondary.firstChild.textContent = "Comment fonctionnent l’activation et la livraison ";
      document.querySelector("#view-home .hero-grid article h2").textContent = "Netflix Premium Ultra HD quatre écrans";
    });
    const geometry = await page.evaluate(heroGeometry);
    assert.deepEqual(geometry.escapes, []);
    const heights = await page.locator("#view-home .hero-grid button.route-link").evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height));
    assert.ok(heights.every(height => height >= 48), `boutons trop bas : ${heights}`);
  } finally {
    await context.close();
  }
});
