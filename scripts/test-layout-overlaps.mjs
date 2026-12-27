// Les éléments fixes et l'en-tête ne se recouvrent pas : bandeau de
// confidentialité, barre du panier, notification, bouton WhatsApp et logo.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const chrome = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" };
const languages = ["fr", "en", "ar"];
const added = { fr: "Ajouté !", en: "Added!", ar: "تمت الإضافة!" };
let guest, admin, browser;

before(async () => {
  [guest, admin] = await Promise.all([
    startInterfaceServer({ authenticated: false }),
    startInterfaceServer({ authenticated: true }),
  ]);
  browser = await chromium.launch(chrome);
});

after(async () => {
  await browser?.close();
  await Promise.all([guest?.close(), admin?.close()]);
});

async function openPage({ language, width, height = 800, path = "/netflix-algerie", state = "guest", refuseConsent = true }) {
  const server = state === "admin" ? admin : guest;
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  await context.route("**/*", route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
  // La vérification de session reste en attente : le libellé le plus long est affiché.
  if (state === "checking") await context.route("**/api/session", () => {});
  const page = await context.newPage();
  await page.goto(`${server.origin}${language === "fr" ? "" : `/${language}`}${path}`);
  await page.waitForFunction(expected => document.documentElement.lang === expected, language);
  if (state === "admin") await page.waitForFunction(() => !document.querySelector("#mobile-menu .admin-link").classList.contains("hidden"));
  if (state === "guest") await page.waitForFunction(() => document.querySelector("#mobile-menu .account-link").dataset.route === "login" && !document.querySelector("#mobile-menu .account-link").textContent.includes("…"));
  await page.evaluate(() => document.fonts.ready);
  if (refuseConsent) await page.locator("#decline-marketing").click();
  return { context, page };
}

const box = (page, selector) => page.locator(selector).evaluate(element => {
  const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
  return { left, right, top, bottom, width, height };
});

// Part de la surface d'un élément qui reçoit réellement le clic.
const reachable = (page, selector) => page.locator(selector).evaluateAll(elements => elements.map(element => {
  const rect = element.getBoundingClientRect();
  let hits = 0, total = 0;
  for (let x = rect.left + 2; x < rect.right; x += 4) for (let y = rect.top + 2; y < rect.bottom; y += 4) {
    total += 1;
    if (element.contains(document.elementFromPoint(x, y))) hits += 1;
  }
  return { text: element.textContent.trim(), ratio: total ? hits / total : 0 };
}));

describe("agencement", { concurrency: 4 }, () => {
for (const language of languages) for (const state of ["guest", "checking", "admin"]) {
  test(`${language} ${state} · l'en-tête garde un écart entre chaque élément`, { timeout: 30000 }, async () => {
    const { context, page } = await openPage({ language, state, width: 320 });
    try {
      const problems = [];
      for (const width of [320, 340, 360, 390, 480, 639, 640, 700, 767, 768, 820, 1023, 1024, 1100, 1279, 1280, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        problems.push(...await page.evaluate(width => {
          const header = document.querySelector("header");
          const controls = [...header.querySelectorAll(":scope > div button:not([role='option'])")]
            .filter(control => control.checkVisibility())
            .map(control => ({ name: (control.getAttribute("aria-label") || control.textContent).trim().replace(/\s+/g, " ").slice(0, 24), rect: control.getBoundingClientRect(), control }))
            .sort((a, b) => a.rect.left - b.rect.left);
          const found = [];
          controls.forEach(({ name, rect }, index) => {
            if (rect.left < 0 || rect.right > width) found.push(`${width}px : « ${name} » sort de l'écran`);
            const next = controls[index + 1];
            const gap = next ? next.rect.left - rect.right : Infinity;
            if (gap < 7.5) found.push(`${width}px : ${gap.toFixed(1)} px entre « ${name} » et « ${next.name} »`);
            if (rect.height > 50) found.push(`${width}px : « ${name} » passe sur plusieurs lignes`);
          });
          const brand = header.querySelector(".route-link[data-route='home']");
          const brandName = brand.querySelector(".font-title").getBoundingClientRect();
          if (brandName.height > 32) found.push(`${width}px : le logo passe sur deux lignes`);
          const beside = controls.filter(({ control }) => control !== brand);
          const brandGap = Math.min(...beside.map(({ rect }) => Math.max(rect.left - brandName.right, brandName.left - rect.right)));
          if (brandGap < 12) found.push(`${width}px : ${brandGap.toFixed(1)} px après le logo`);
          const toggle = document.getElementById("mobile-menu-toggle").getBoundingClientRect();
          if (toggle.width && toggle.width < 43.5) found.push(`${width}px : bouton du menu écrasé (${toggle.width} px)`);
          if (document.documentElement.scrollWidth > width) found.push(`${width}px : la page défile sur le côté`);
          return found;
        }, width));
      }
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  });
}

for (const language of languages) for (const width of [320, 390, 767]) {
  test(`${language} ${width}px · le bandeau de confidentialité laisse « Voir le panier » visible`, { timeout: 20000 }, async () => {
    const { context, page } = await openPage({ language, width, refuseConsent: false });
    try {
      await page.locator("main button:visible").first().click();
      const [banner, bar] = [await box(page, "#marketing-consent-banner"), await box(page, "#mobile-cart-bar")];
      assert.ok(banner.bottom <= bar.top, `bandeau jusqu'à ${banner.bottom}, barre à partir de ${bar.top}`);
      assert.ok(banner.top >= 0);
      assert.equal((await reachable(page, "#mobile-cart-button"))[0].ratio > 0.95, true);
      await page.locator("#mobile-cart-button").click({ timeout: 3000 });
      await page.waitForFunction(() => document.body.dataset.route === "cart");
    } finally {
      await context.close();
    }
  });
}

for (const language of languages) for (const width of [320, 390, 768, 1023, 1280]) {
  test(`${language} ${width}px · la notification reste lisible quand le bandeau est affiché`, { timeout: 20000 }, async () => {
    const { context, page } = await openPage({ language, width, refuseConsent: false });
    try {
      await page.locator("main button:visible").first().click();
      await page.waitForFunction(() => getComputedStyle(document.getElementById("toast")).opacity === "1");
      const toast = await box(page, "#toast");
      for (const selector of ["#marketing-consent-banner", "header"]) {
        const other = await box(page, selector);
        const apart = toast.bottom <= other.top || toast.top >= other.bottom || toast.right <= other.left || toast.left >= other.right;
        assert.ok(apart, `notification ${JSON.stringify(toast)} sur ${selector} ${JSON.stringify(other)}`);
      }
    } finally {
      await context.close();
    }
  });
}

for (const language of languages) for (const width of [320, 390, 768, 1280]) {
  test(`${language} ${width}px · la notification est centrée et ne prend jamais le clic`, { timeout: 20000 }, async () => {
    const { context, page } = await openPage({ language, width });
    try {
      const button = page.locator("main button:visible").first();
      await button.click();
      await page.waitForFunction(() => getComputedStyle(document.getElementById("toast")).opacity === "1");
      assert.equal(await button.evaluate(element => element.textContent.trim()), added[language]);
      const toast = await box(page, "#toast");
      assert.ok(Math.abs((toast.left + toast.right) / 2 - width / 2) <= 1, `centre à ${(toast.left + toast.right) / 2} pour ${width} px`);
      assert.ok(toast.left >= 12 && toast.right <= width - 12);
      assert.equal(await page.locator("#toast").evaluate(element => getComputedStyle(element).pointerEvents), "none");
    } finally {
      await context.close();
    }
  });
}

for (const language of languages) for (const width of [320, 390, 768, 1024, 1280, 1366, 1440, 1536]) {
  test(`${language} ${width}px · les liens du bas de page sont entièrement cliquables`, { timeout: 20000 }, async () => {
    const { context, page } = await openPage({ language, width, path: "/" });
    try {
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const links = await reachable(page, "footer a[data-route='legal'], #open-cookie-preferences");
      assert.equal(links.length, 4);
      assert.deepEqual(links.filter(({ ratio }) => ratio < 0.99), []);
    } finally {
      await context.close();
    }
  });
}

for (const language of languages) test(`${language} · le lien d'aide du bandeau supérieur se touche facilement`, { timeout: 20000 }, async () => {
  const { context, page } = await openPage({ language, width: 320, path: "/" });
  try {
    const heights = [];
    for (const width of [320, 390, 640, 768]) {
      await page.setViewportSize({ width, height: 800 });
      heights.push(await page.locator(".support-strip-link").evaluate(link => {
        const rect = link.getBoundingClientRect();
        let touch = 0;
        for (let y = Math.max(0, rect.top); y < rect.bottom; y += 1) if (link.contains(document.elementFromPoint(rect.left + rect.width / 2, y))) touch += 1;
        return touch;
      }));
    }
    assert.ok(heights.every(height => height >= 40), `hauteurs : ${heights.join(", ")}`);
  } finally {
    await context.close();
  }
});
});
