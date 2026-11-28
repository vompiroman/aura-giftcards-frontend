import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { startInterfaceServer } from "./interface-fixture.mjs";

const enabled = Boolean(process.env.VITE_CHECKOUT_GUEST_LOGIN_AB_START);
const study = process.argv[2] === "--study";
const [studyLanguage, studyArm] = process.argv.slice(3);
if (study && (!enabled || !["fr", "en", "ar"].includes(studyLanguage) || !["A", "B"].includes(studyArm))) {
  throw new Error("Compile avec une date de début locale, puis indique --study fr A, --study en B ou une autre combinaison FR/EN/AR et A/B.");
}
const screenshots = enabled && process.env.AURA_AB_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const server = await startInterfaceServer({ authenticated: false });
const browser = await chromium.launch({ channel: "chrome", headless: !study });
const labels = {
  fr: ["Se connecter", "Se connecter et reprendre mon panier"],
  en: ["Sign in", "Sign in and return to my cart"],
  ar: ["تسجيل الدخول", "سجّل الدخول للعودة إلى سلتك"],
};
const user = { id: "ab-fixture", email: "client@example.test", user_metadata: {
  first_name: "Camille", last_name: "Test", phone: "+213555010100",
} };

try {
  for (const [lang, [control, treatment]] of Object.entries(labels)) {
    if (study && lang !== studyLanguage) continue;
    for (const width of study ? [390] : [320, 390]) {
      for (const arm of ["A", "B"]) {
        if (study && arm !== studyArm) continue;
        const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
        let signedIn = false;
        let loginAttempts = 0;
        const measured = [];
        const journeyId = (arm === "A" ? "0" : "f") + "50e8400-e29b-41d4-a716-446655440000";
        await context.addInitScript(id => {
          Object.defineProperty(Crypto.prototype, "randomUUID", { value: () => id });
          if (!sessionStorage.getItem("aura_checkout_cart")) {
            sessionStorage.setItem("aura_checkout_cart", JSON.stringify([
              { name: "Netflix Premium", service: "Netflix", duration: "1 mois", price: 600 },
              { name: "Spotify Family", service: "Spotify", duration: "1 mois", price: 800 },
            ]));
          }
        }, journeyId);
        await context.route("**/*", route => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin !== server.origin) return route.abort();
          if (url.pathname === "/api/session") return route.fulfill({ json: signedIn ? { authenticated: true, user } : { authenticated: false } });
          if (url.pathname === "/api/login") {
            if (!study && ++loginAttempts === 1) return route.fulfill({ status: 401, json: { message: "Fixture" } });
            signedIn = true;
            return route.fulfill({ json: { user } });
          }
          if (url.pathname === "/api/checkout-funnel") {
            measured.push(request.postDataJSON());
            return route.fulfill({ status: 204 });
          }
          return route.continue();
        });
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(8000);
          const prefix = lang === "fr" ? "/" : "/" + lang;
          const sessionReady = page.waitForResponse(r => r.url().endsWith("/api/session"));
          await page.goto(server.origin + prefix + "#cart");
          await sessionReady;
          const button = page.locator('#checkout-auth-gate [data-auth-panel-target="signin"]');
          await button.waitFor();
          assert.equal(await button.innerText(), control);
          assert.equal(measured.length, 0);
          await page.locator("#preferences-checkout").check();
          await page.locator("#accept-marketing").click();
          const expected = enabled && arm === "B" ? treatment : control;
          await page.getByRole("button", { name: expected, exact: true }).and(button).waitFor();
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          if (study) {
            console.log("Compte fictif client@example.test · Mot de passe Fictitious-preview-pass-42!");
            console.log("Ferme la fenêtre Chrome à la fin de la séance.");
            await page.waitForEvent("close", { timeout: 0 });
            continue;
          }
          if (screenshots && width === 390) {
            await button.scrollIntoViewIfNeeded();
            await page.screenshot({ path: resolve(screenshots, `panier-${lang}-${arm}.png`), animations: "disabled" });
          }
          if (enabled && arm === "B" && width === 390) {
            const next = { fr: "en", en: "ar", ar: "fr" }[lang];
            async function switchLanguage(language) {
              const menu = page.locator("#mobile-menu-toggle");
              if (await menu.getAttribute("aria-expanded") === "false") await menu.click();
              await page.locator('[aria-controls="mobile-language-options"]').click();
              await page.locator(`#mobile-language-options [data-language-option="${language}"]`).click();
              await page.getByRole("button", { name: labels[language][1], exact: true }).and(button).waitFor();
            }
            await switchLanguage(next);
            await switchLanguage(lang);
          }
          await page.reload();
          await page.getByRole("button", { name: expected, exact: true }).and(button).waitFor();
          await button.click();
          await page.locator("#signin-email").fill(user.email);
          await page.locator("#signin-password").fill("Fictitious-preview-pass-42!");
          const failed = page.waitForResponse(r => r.url().endsWith("/api/login"));
          await page.locator('#signin-form [type="submit"]').click();
          assert.equal((await failed).status(), 401);
          await page.locator("#auth-feedback").waitFor();
          await page.locator('#signin-form [type="submit"]').click();
          await page.locator("#checkout-info").waitFor();
          assert.equal(await page.locator("#cart-count").innerText(), "2");
          await page.waitForResponse(r => r.url().endsWith("/api/checkout-funnel"), { timeout: 800 }).catch(() => {});
          const events = measured.filter(entry => entry.experiment_event);
          assert.deepEqual(events.map(entry => entry.experiment_event), enabled
            ? ["guest_login_exposure", "guest_login_auth_error"] : []);
          assert.ok(events.every(entry => entry.journey_id === journeyId && !("services" in entry)));
          assert.ok(measured.some(entry => entry.stage === "customer_info"));
        } finally {
          await context.close();
        }
      }
    }
  }
  if (!study) console.log(`12 parcours Playwright vérifiés, expérience ${enabled ? "configurée localement" : "désactivée"}.`);
} finally {
  await browser.close();
  await server.close();
}
