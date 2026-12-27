import { clearAuthSession, readRecoveryLocation, recoveryRouteHash } from "./session.js";
import { createSessionRecovery } from "./session-recovery.js";
import { authenticatedRequest } from "./authenticated-request.js";
import { createPartnerUI, partnerAnswers, partnerReduction, partnerSavings, tierNames } from "./partner.js";
import { formatAlgerianPhoneInput, normalizeAlgerianPhone } from "./phone.js";
import { orderItemPresentation, prioritizeOrder } from "./order-display.js";
import { bindFieldValidation } from "./form-validation.js";
import { createReviews, isDeliveredOrder } from "./reviews.js";
import {
  allowedCartPrices, contentRoutes, landingRoutes, localizedPath, productSchema,
  seoAlternates, seoRoutes, siteOrigin, splitLocalizedPath,
} from "./catalog.js";
import { createCheckoutFunnel } from "./checkout-funnel.js";
import {
  formatLocalizedDate,
  formatLocalizedNumber,
  getLanguage,
  getLocale,
  initializeI18n,
  setLanguage,
  t,
} from "./i18n.js";

initializeI18n();

const initialQueryParams = new URLSearchParams(window.location.search);
let capturedRecoveryToken = null;
let recoveryRequested = false;
let recoveryCheck = Promise.resolve();
let recoveryVersion = 0;

function captureRecoveryLocation() {
  const { recovery, token, sensitive } = readRecoveryLocation(window.location, capturedRecoveryToken);
  recoveryRequested = recovery;
  capturedRecoveryToken = token;
  if (sensitive) {
    if (window.location.hash !== recoveryRouteHash || window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname + (recovery ? recoveryRouteHash : "#login"));
    }
  }
}
captureRecoveryLocation();

const views = [...document.querySelectorAll("[data-view]")];

// Every scroll started from JavaScript goes through this choice: an explicit
// behavior "smooth" overrides the CSS reduced-motion rule, so the system
// preference is read again at each scroll.
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const scrollMotion = () => reducedMotion.matches ? "instant" : "smooth";
    const navLinks = [...document.querySelectorAll(".nav-link")];
    const mobileMenu = document.getElementById("mobile-menu");
    const mobileToggle = document.getElementById("mobile-menu-toggle");
    const cartCount = document.getElementById("cart-count");
    const toast = document.getElementById("toast");
    const toastMessage = document.getElementById("toast-message");
    const accountLinks = [...document.querySelectorAll(".account-link")];
    const adminLinks = [...document.querySelectorAll(".admin-link")];
    const sessionSignoutButtons = [...document.querySelectorAll(".session-signout")];
const profileSaveStatus = document.getElementById("profile-save-status");
const marketingConsentBanner = document.getElementById("marketing-consent-banner");
const funnel = createCheckoutFunnel({
  settings: localStorage,
  session: sessionStorage,
  guestLoginStart: import.meta.env.VITE_CHECKOUT_GUEST_LOGIN_AB_START,
  uuid: () => crypto.randomUUID(),
  send: async (payload, signal) => (await fetch("/api/checkout-funnel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    body: JSON.stringify(payload),
  })).ok,
});
const bannerMeasurement = document.getElementById("preferences-checkout");
let consentOpener = null;
    // Keep authentication same-origin. Vercel and the local Vite server proxy
    // /api to Render, so HttpOnly cookies never become third-party cookies.
    const API_BASE = "/api";
    let clientErrorReportInFlight = false;
    function reportClientError({ event = "runtime", message = "Unexpected client error", source = "browser", line, column } = {}) {
      if (clientErrorReportInFlight) return;
      clientErrorReportInFlight = true;
      const payload = {
        event: String(event).slice(0, 40),
        message: String(message).replace(/[?#].*$/, "").slice(0, 300),
        route: window.location.pathname.slice(0, 160),
        source: String(source).split(/[?#]/)[0].slice(0, 160),
        line: Number.isFinite(Number(line)) ? Number(line) : undefined,
        column: Number.isFinite(Number(column)) ? Number(column) : undefined,
      };
      fetch(`${API_BASE}/client-errors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        keepalive: true,
        body: JSON.stringify(payload),
      }).catch(() => {}).finally(() => { clientErrorReportInFlight = false; });
    }
    window.addEventListener("error", event => reportClientError({
      event: "runtime",
      message: event.message || "Window error",
      source: event.filename || "browser",
      line: event.lineno,
      column: event.colno,
    }));
    window.addEventListener("unhandledrejection", event => reportClientError({
      event: "unhandledrejection",
      message: event.reason instanceof Error ? event.reason.message : "Unhandled promise rejection",
      source: "promise",
    }));
    const authFeedback = document.getElementById("auth-feedback");
    let authRevision = 0;
    let sessionCheckPending = true;
    let paymentReturnHandled = false;
    let activeOrderId = sessionStorage.getItem("aura_order_id") || "";
    let highlightedOrderId = "";
    let currentUser = null;
    let partnerUI;
    let checkoutBusy = false;
    const initialPaymentOrder = initialQueryParams.get("order_id") || initialQueryParams.get("orderId");
    const sessionRecovery = createSessionRecovery({
      request: signal => apiRequest("/session", { method: "POST", body: "{}", cache: "no-store", signal }),
      onStatus: status => {
        sessionCheckPending = ["checking", "retrying"].includes(status);
        const message = status === "retrying"
          ? "Connexion momentanément indisponible. Nouvelle tentative automatique…"
          : "Restauration de ta connexion…";
        const notice = document.getElementById("session-recovery-status");
        if (notice) {
          notice.textContent = t(message);
          notice.classList.toggle("hidden", !sessionCheckPending || Boolean(currentUser));
        }
        if (!currentUser) {
          accountLinks.forEach(link => { link.textContent = sessionCheckPending ? t("Restauration de ta connexion…") : t("Se connecter"); });
          if (activeRoute === "order") void loadMyOrders();
        }
      },
      onResult: result => {
        const partnerWasOpen = activeRoute === "partner";
        const previousUser = currentUser?.id;
        setAccountState(result.authenticated ? result.user : null);
        if (!result.authenticated) {
          adminInstance?.invalidate();
          if (activeRoute === "admin") showRoute("login", undefined, { replace: true });
          if (partnerWasOpen && previousUser) partnerUI.draw();
          return;
        }
        if (activeRoute === "admin" && result.user.is_admin === true) void loadAdminDashboard();
        else if (activeRoute === "order") void loadMyOrders();
        if (activeRoute === "login" && !recoveryRequested) {
          showRoute(cart.length ? "cart" : result.user.is_admin === true ? "admin" : "order", undefined, { replace: true });
        }
        if (partnerWasOpen && activeRoute === "partner" && previousUser !== result.user.id) void partnerUI.open();
        void restorePartnerApplication(result.user).then(applied=>{
          if (applied && activeRoute !== "partner") showRoute("partner", undefined, { replace: true });
        });
        if (!paymentReturnHandled) { paymentReturnHandled = true; void verifyPaymentReturn(); }
      },
    });
    let lastSavedProfile = "";
    let profileSaveQueue = Promise.resolve();
    let pendingProfileSave = null;
    let checkoutProfileSubmit = null;
let loadedOrders = [];
let activePromo = null;
let promoValidation = null;
let activeRenewalOffer = null;
let pendingPaymentAttempt = null;
const netflixLoginRequests = new Map();

    // Purge tokens and cached profile data left by pre-cookie deployments.
    clearAuthSession(sessionStorage, localStorage);

    function warmApiConnection() {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 20000);
      fetch(`${API_BASE}/healthz`, {
        method: "GET",
        cache: "no-store",
        credentials: "include",
        signal: controller.signal
      }).catch(() => {}).finally(() => window.clearTimeout(timer));
    }

    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(warmApiConnection, { timeout: 1000 });
    } else {
      window.setTimeout(warmApiConnection, 0);
    }

try {
  localStorage.removeItem("aura_marketing_consent");
  localStorage.removeItem("aura_marketing_attribution");
} catch { /* Browser storage can be blocked. */ }
function openConsentPreferences() {
  bannerMeasurement.checked = funnel.consent() === true;
  marketingConsentBanner.classList.remove("hidden");
}
function saveConsentPreferences(measurement) {
  funnel.setConsent(measurement);
  marketingConsentBanner.classList.add("hidden");
  if (measurement) recordCheckoutView();
  else renderGuestLoginLabel();
  consentOpener?.focus({ preventScroll: true });
  consentOpener = null;
}
if (funnel.consent() === null) openConsentPreferences();
document.getElementById("open-cookie-preferences").addEventListener("click", event => {
  consentOpener = event.currentTarget;
  openConsentPreferences();
  bannerMeasurement.focus();
});
document.getElementById("accept-marketing").addEventListener("click", () => saveConsentPreferences(bannerMeasurement.checked));
document.getElementById("decline-marketing").addEventListener("click", () => saveConsentPreferences(false));
marketingConsentBanner.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !consentOpener) return;
  marketingConsentBanner.classList.add("hidden");
  consentOpener.focus({ preventScroll: true });
  consentOpener = null;
});

    const CART_STORAGE_KEY = "aura_checkout_cart";
    const RENEWAL_ORDER_STORAGE_KEY = "aura_checkout_renewal_order_id";
    const RENEWAL_OFFER_STORAGE_KEY = "aura_checkout_renewal_offer";

    function loadSavedCart() {
      try {
        const stored = JSON.parse(sessionStorage.getItem(CART_STORAGE_KEY) || "[]");
        if (!Array.isArray(stored)) return [];
        return stored.slice(0, 20).flatMap((item) => {
          const name = String(item?.name || "");
          const service = String(item?.service || "");
          const duration = String(item?.duration || "");
          const price = allowedCartPrices.get(`${service}|${name}|${duration}`);
          return price === undefined ? [] : [{ name, service, duration, price }];
        });
      } catch {
        sessionStorage.removeItem(CART_STORAGE_KEY);
        return [];
      }
    }

    function persistCart() {
      if (cart.length > 0) sessionStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
      else {
        sessionStorage.removeItem(CART_STORAGE_KEY);
        setRenewalOrderId(null);
      }
    }

    function loadSavedRenewalOrderId() {
      const value = String(sessionStorage.getItem(RENEWAL_ORDER_STORAGE_KEY) || "").trim();
      if (/^ORD-[A-Za-z0-9-]{6,40}$/.test(value)) return value;
      sessionStorage.removeItem(RENEWAL_ORDER_STORAGE_KEY);
      return null;
    }

    function normalizeRenewalOffer(value) {
      const percent = Number(value?.discount_percent);
      const subtotal = Number(value?.subtotal);
      const discountAmount = Number(value?.discount_amount);
      const total = Number(value?.total);
      if (
        value?.eligible !== true
        || !Number.isFinite(percent)
        || percent <= 0
        || percent > 100
        || !Number.isFinite(subtotal)
        || subtotal <= 0
        || !Number.isFinite(discountAmount)
        || discountAmount <= 0
        || !Number.isFinite(total)
        || total !== subtotal - discountAmount
      ) return null;
      return { eligible: true, discount_percent: percent, subtotal, discount_amount: discountAmount, total };
    }

    function loadSavedRenewalOffer() {
      try {
        const offer = normalizeRenewalOffer(JSON.parse(sessionStorage.getItem(RENEWAL_OFFER_STORAGE_KEY) || "null"));
        if (offer) return offer;
      } catch {
        // Invalid session data is cleared below.
      }
      sessionStorage.removeItem(RENEWAL_OFFER_STORAGE_KEY);
      return null;
    }

    function setRenewalOffer(value) {
      activeRenewalOffer = normalizeRenewalOffer(value);
      if (activeRenewalOffer) {
        sessionStorage.setItem(RENEWAL_OFFER_STORAGE_KEY, JSON.stringify(activeRenewalOffer));
      } else {
        sessionStorage.removeItem(RENEWAL_OFFER_STORAGE_KEY);
      }
    }

    function setRenewalOrderId(value) {
      renewalOrderId = typeof value === "string" && /^ORD-[A-Za-z0-9-]{6,40}$/.test(value)
        ? value
        : null;
      if (renewalOrderId) sessionStorage.setItem(RENEWAL_ORDER_STORAGE_KEY, renewalOrderId);
      else {
        sessionStorage.removeItem(RENEWAL_ORDER_STORAGE_KEY);
        setRenewalOffer(null);
      }
    }

    let cart = loadSavedCart();
    let renewalOrderId = loadSavedRenewalOrderId();
    activeRenewalOffer = renewalOrderId ? loadSavedRenewalOffer() : null;
    let activeRoute = "home";
    let routeLanguage = splitLocalizedPath(window.location.pathname).language;
    let renderedLocation = "";
    let netflixAvailability;
    let availabilityCheckedAt = 0;
    let checkingAvailability = false;
    const routeNames = new Set([
      "home", "products", "cart", "order", "login", "faq", "admin", "partner",
      ...Object.keys(landingRoutes),
      ...Object.keys(contentRoutes),
    ]);

    function routeFromLocation() {
      const { path } = splitLocalizedPath(window.location.pathname);
      const matchingLanding = Object.entries(landingRoutes).find(([, page]) => page.path === path);
      if (matchingLanding) return matchingLanding[0];
      const matchingContent = Object.entries(contentRoutes).find(([, page]) => page.path === path);
      if (matchingContent) return matchingContent[0];
      const hashRoute = window.location.hash.replace("#", "");
      return routeNames.has(hashRoute) ? hashRoute : "home";
    }

    function updateRouteMetadata(route) {
      const page = seoRoutes[route] || contentRoutes[route] || seoRoutes.home;
      const title = t(page.title);
      const description = t(page.description);
      const canonicalUrl = siteOrigin + (contentRoutes[route] ? page.path : localizedPath(page.path, routeLanguage));
      const privateRoute = ["cart", "order", "login", "admin", "partner"].includes(route);
      document.title = title;
      document.querySelector('meta[name="description"]')?.setAttribute("content", description);
      document.querySelector('meta[name="robots"]')?.setAttribute("content", privateRoute ? "noindex,nofollow" : "index,follow");
      document.querySelector('meta[property="og:title"]')?.setAttribute("content", title);
      document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
      document.querySelector('meta[property="og:url"]')?.setAttribute("content", canonicalUrl);
      document.querySelector('meta[property="og:type"]')?.setAttribute("content", landingRoutes[route] ? "product" : "website");
      document.querySelector('meta[name="twitter:title"]')?.setAttribute("content", title);
      document.querySelector('meta[name="twitter:description"]')?.setAttribute("content", description);
      document.querySelector('link[rel="canonical"]')?.setAttribute("href", canonicalUrl);

      document.querySelectorAll("link[data-seo-alternate]").forEach(node => node.remove());
      if (seoRoutes[route]) {
        for (const [language, href] of seoAlternates(page.path)) {
          const link = document.createElement("link");
          link.rel = "alternate";
          link.hreflang = language;
          link.href = href;
          link.dataset.seoAlternate = "";
          document.head.append(link);
        }
      }

      document.querySelectorAll("[data-page-schema], [data-route-schema]").forEach(node => node.remove());
      const landing = landingRoutes[route];
      if (landing) {
        const schema = document.createElement("script");
        schema.type = "application/ld+json";
        schema.dataset.routeSchema = "";
        schema.textContent = JSON.stringify(productSchema(landing, canonicalUrl, {
          available: Date.now() - availabilityCheckedAt < 60_000 ? netflixAvailability : undefined,
          translate: t,
        }));
        document.head.append(schema);
      }
    }

    function updateCrawlableLinks(route) {
      for (const link of document.querySelectorAll("a[data-route]")) {
        const page = seoRoutes[link.dataset.route];
        if (!page) continue;
        link.setAttribute("href", localizedPath(page.path, routeLanguage)
          + (link.dataset.scroll ? `#${link.dataset.scroll}` : ""));
      }
      const path = seoRoutes[route]?.path || "/";
      for (const link of document.querySelectorAll("a[data-seo-language]")) {
        const language = link.dataset.seoLanguage;
        link.setAttribute("href", localizedPath(path, language));
        if (language === routeLanguage) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
    }

    async function refreshNetflixAvailability() {
      const notice = document.getElementById("netflix-stock-notice");
      if (checkingAvailability || Date.now() - availabilityCheckedAt < 60_000) return;
      notice.classList.add("hidden");
      checkingAvailability = true;
      try {
        const response = await fetch("/api/catalog/netflix-availability", {
          credentials: "omit", signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) return;
        const { available } = await response.json();
        if (typeof available !== "boolean") return;
        netflixAvailability = available;
        availabilityCheckedAt = Date.now();
        if (activeRoute === "landing-netflix") updateRouteMetadata(activeRoute);
        notice.classList.toggle("hidden", available);
      } catch { /* Initial HTML leaves availability unspecified. */ }
      finally { checkingAvailability = false; }
    }

    function updateMobileCartBar() {
      const bar = document.getElementById("mobile-cart-bar");
      if (!bar) return;
      const visibleRoutes = new Set(["home", "products", ...Object.keys(landingRoutes)]);
      const shouldShow = cart.length > 0 && visibleRoutes.has(activeRoute);
      const subtotal = cart.reduce((sum, item) => sum + Number(item.price || 0), 0);
      const discount = cartSavings(subtotal);
      const total = Math.max(0, subtotal - discount);
      const summary = document.getElementById("mobile-cart-summary");
      const totalLabel = document.getElementById("mobile-cart-total");
      if (summary) summary.textContent = `${cart.length} article${cart.length > 1 ? "s" : ""} · ${formatPrice(total)}`;
      if (totalLabel) totalLabel.textContent = discount > 0 ? `Remise incluse · −${formatPrice(discount)}` : "Paiement CIB / Edahabia";
      bar.classList.toggle("hidden", !shouldShow);
      bar.setAttribute("aria-hidden", String(!shouldShow));
      document.body.classList.toggle("has-mobile-cart-bar", shouldShow);
    }

    function setAuthFeedback(message, isError = true) {
      if (!authFeedback) return;
      authFeedback.textContent = t(message);
      authFeedback.classList.toggle("hidden", !message);
      authFeedback.classList.remove("bg-red-50", "text-red-800", "bg-green-50", "text-green-800");
      authFeedback.classList.add(isError ? "bg-red-50" : "bg-green-50", isError ? "text-red-800" : "text-green-800");
    }

    const publicAuthPaths = new Set([
      "/login",
      "/register",
      "/forgot-password",
      "/reset-password",
      "/refresh-session",
      "/session",
      "/logout",
    ]);

    function clearCurrentAuthSession({ redirectToLogin = true } = {}) {
      interruptSessionRestore();
      clearAuthSession(sessionStorage, localStorage);
      setAccountState(null);
      adminInstance?.invalidate();
      adminInstance?.clearRevenueReport();
      if (redirectToLogin && ["admin", "order"].includes(activeRoute)) showRoute("login", undefined, { replace: true });
    }

    async function refreshAuthSession() {
      // Recovery, focus and failed API requests share the same rotation.
      // Only /session's confirmed anonymous result can sign a customer out.
      return sessionRecovery.check({ force: true, throwOnError: true });
    }
    async function apiRequest(path, requestOptions = {}) {
      const usesPublicAuth = publicAuthPaths.has(path);
      const headers = { "Content-Type": "application/json", "Accept-Language": getLanguage(), ...(requestOptions.headers || {}) };
      try {
        const response = await authenticatedRequest({
          publicAuth: usesPublicAuth,
          getRevision: () => authRevision,
          restore: refreshAuthSession,
          request: async () => {
            // Each attempt gets its own deadline. Waiting for a cold-start
            // restoration must not consume the subsequent request's timeout.
            const controller = new AbortController();
            const timeoutId = window.setTimeout(() => controller.abort(), usesPublicAuth ? 65000 : 30000);
            try {
              return await fetch(`${API_BASE}${path}`, {
                ...requestOptions, headers, credentials: "include",
                signal: requestOptions.signal ? AbortSignal.any([requestOptions.signal, controller.signal]) : controller.signal,
              });
            } finally { window.clearTimeout(timeoutId); }
          },
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          const message = typeof payload?.error === "string"
            ? payload.error
            : typeof payload?.message === "string" ? payload.message : `Erreur API (${response.status})`;
          throw Object.assign(new Error(t(message)), { code: payload?.code, status: response.status, originalMessage: message });
        }
        return payload;
      } catch (error) {
        if (error?.name === "AbortError") {
          throw new Error("Le service met plus de temps que prévu. Réessaie dans quelques instants.");
        }
        if (error instanceof TypeError) {
          throw new Error("Impossible de joindre le service. Vérifie ta connexion puis réessaie.");
        }
        throw error;
      }
    }
    function apiProductName(item) {
      const names = {
        "Snapchat+|3 mois": "Snapchat+ 3 mois",
        "Snapchat+|6 mois": "Snapchat+ 6 mois",
        "Netflix Premium|1 mois": "Netflix Premium 1 mois",
        "Netflix Premium|2 mois": "Netflix Premium 2 mois",
        "Spotify Family|1 mois": "Spotify Family 1 mois",
        "Spotify Family|1 an": "Spotify Family 1 an",
        "Crunchyroll Mega Fan|1 mois": "Crunchyroll Mega Fan 1 mois",
        "Crunchyroll Mega Fan|1 an": "Crunchyroll Mega Fan 1 an"
      };
      return names[`${item.name}|${item.duration}`] || `${item.service} ${item.duration}`;
    }

    function localizedSubscriptionName(value) {
      return String(value || "")
        .replaceAll("3 mois", t("3 mois"))
        .replaceAll("6 mois", t("6 mois"))
        .replaceAll("2 mois", t("2 mois"))
        .replaceAll("1 mois", t("1 mois"))
        .replaceAll("1 an", t("1 an"));
    }

    function profileNames(metadata = {}) {
      let firstName = String(metadata.first_name || "").trim();
      let lastName = String(metadata.last_name || "").trim();
      const fullName = String(metadata.full_name || "").trim();
      if ((!firstName || !lastName) && fullName) {
        const parts = fullName.split(/\s+/);
        if (!firstName) firstName = parts.shift() || "";
        if (!lastName) lastName = parts.join(" ");
      }
      return { firstName, lastName };
    }

    function setAccountState(user) {
      const accountChanged = (currentUser?.id ?? currentUser?.email) !== (user?.id ?? user?.email);
      if (accountChanged) {
        authRevision += 1;
        if (currentUser) {
          funnel.reset({ discard: true });
          setRenewalOrderId(null);
          sessionStorage.removeItem("aura_partner_checkout_attempt");
        }
        customerForm.reset();
        validateCheckoutFields.clear();
        profileSaveStatus.textContent = "";
        profileSaveStatus.classList.add("hidden");
        lastSavedProfile = "";
        profileSaveQueue = Promise.resolve();
        pendingProfileSave = null;
        checkoutProfileSubmit = null;
        document.getElementById("to-payment").disabled = false;
        setCheckoutStep(1, { scroll: false, measure: false });
        pendingPaymentAttempt = null;
        clearPromo();
      }
      if (accountChanged || currentUser?.is_admin !== user?.is_admin) {
        adminInstance?.invalidate();
        adminInstance?.resetSecurity();
        netflixLoginRequests.clear();
      }
      currentUser = user || null;
      if (partnerUI) void partnerUI.refresh({force:true}).catch(()=>undefined);
      if (currentUser) sessionRecovery.resume();
      const authenticated = Boolean(currentUser);
      const isAdminUser = authenticated && currentUser.is_admin === true;
      accountLinks.forEach(link => {
        link.dataset.route = authenticated ? "order" : "login";
        link.textContent = authenticated ? "Mes commandes" : "Se connecter";
      });
      sessionSignoutButtons.forEach(button => button.classList.toggle("hidden", !authenticated));
      adminLinks.forEach(link => link.classList.toggle("hidden", !isAdminUser));
      const adminIdentity = document.getElementById("admin-identity");
      if (adminIdentity) adminIdentity.textContent = isAdminUser ? `Connecté en tant que ${currentUser.email || t("administrateur")}` : "";
      syncCheckoutAccess();
      if (activeRoute === "cart") recordCheckoutView();
      if (!authenticated) return;

      const metadata = currentUser.user_metadata || {};
      const { firstName, lastName } = profileNames(metadata);
      const fields = {
        "customer-first-name": firstName,
        "customer-last-name": lastName,
        "customer-email": currentUser.email || "",
        "customer-whatsapp": metadata.phone || ""
      };
      Object.entries(fields).forEach(([id, value]) => {
        const input = document.getElementById(id);
        if (input && !input.value.trim() && value) input.value = value;
      });
      if (accountChanged) lastSavedProfile = JSON.stringify({
        first_name: firstName, last_name: lastName, phone: String(metadata.phone || "").trim()
      });
    }

    function checkoutProfileData() {
      return {
        first_name: document.getElementById("customer-first-name").value.trim(),
        last_name: document.getElementById("customer-last-name").value.trim(),
        phone: document.getElementById("customer-whatsapp").value.trim()
      };
    }

    const checkoutCredentialFields = {
      spotify: {
        email: "spotify-account-email",
        password: "spotify-account-password",
      },
      crunchyroll: {
        email: "crunchyroll-account-email",
        password: "crunchyroll-account-password",
      },
    };

    function setCheckoutCredentialRequirement(service, enabled) {
      const config = checkoutCredentialFields[service];
      if (!config) return;
      for (const id of Object.values(config)) {
        const input = document.getElementById(id);
        if (!input) continue;
        input.disabled = !enabled;
        input.required = enabled;
        if (!enabled) input.value = "";
      }
    }

    function checkoutActivationCredentials() {
      const payload = {};
      for (const [service, config] of Object.entries(checkoutCredentialFields)) {
        const serviceLabel = service[0].toUpperCase() + service.slice(1);
        if (!cart.some(item => item.service === serviceLabel)) continue;
        payload[service] = {
          email: document.getElementById(config.email)?.value.trim() || "",
          password: document.getElementById(config.password)?.value || "",
        };
      }
      return Object.keys(payload).length > 0 ? payload : undefined;
    }

    async function checkoutPayloadFingerprint(payload) {
      const encoded = new TextEncoder().encode(JSON.stringify(payload));
      if (!globalThis.crypto?.subtle) return `no-cache-${Date.now()}-${Math.random()}`;
      const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    }

    function clearCheckoutCredentialPasswords() {
      for (const config of Object.values(checkoutCredentialFields)) {
        const input = document.getElementById(config.password);
        if (input) input.value = "";
      }
    }

    function saveCheckoutProfile({ quiet = false } = {}) {
      if (!currentUser) return Promise.resolve(false);
      const profile = checkoutProfileData();
      if (!profile.first_name && !profile.last_name && !profile.phone) return Promise.resolve(false);
      const signature = JSON.stringify(profile);
      const revision = authRevision;
      if (pendingProfileSave?.signature === signature && pendingProfileSave.revision === revision) {
        return pendingProfileSave.promise;
      }
      const save = profileSaveQueue.then(async () => {
        if (revision !== authRevision) return false;
        if (signature === lastSavedProfile) return true;
        profileSaveStatus.textContent = "Enregistrement dans ton compte…";
        profileSaveStatus.classList.remove("hidden", "text-green-700", "text-red-700");
        try {
          await apiRequest("/update-profile", { method: "POST", body: signature });
          if (revision !== authRevision) return false;
          currentUser.user_metadata = { ...(currentUser.user_metadata || {}), ...profile };
          lastSavedProfile = signature;
          profileSaveStatus.textContent = "Informations enregistrées dans ton compte.";
          profileSaveStatus.classList.add("text-green-700");
          return true;
        } catch (error) {
          if (revision !== authRevision) return false;
          profileSaveStatus.textContent = error.message || "Impossible d’enregistrer ces informations.";
          profileSaveStatus.classList.add("text-red-700");
          if (!quiet) showToast(profileSaveStatus.textContent);
          return false;
        }
      }).finally(() => {
        if (pendingProfileSave?.promise === save) pendingProfileSave = null;
      });
      pendingProfileSave = { signature, revision, promise: save };
      profileSaveQueue = save;
      return save;
    }

    function interruptSessionRestore() {
      authRevision += 1;
      sessionRecovery.stop();
    }

    function formatPrice(value) {
      const currency = getLanguage() === "ar" ? "دج" : getLanguage() === "en" ? "DZD" : "DA";
      return `${formatLocalizedNumber(value)} ${currency}`;
    }

    function escapeHTML(value) {
      return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[character]);
    }

    function renewalCartItem(item) {
      const rawName = String(item?.name || item?.service || "").trim();
      const lowerName = rawName.toLowerCase();
      const service = lowerName.includes("netflix")
        ? "Netflix"
        : lowerName.includes("spotify")
          ? "Spotify"
          : lowerName.includes("crunchyroll")
            ? "Crunchyroll"
            : lowerName.includes("snapchat") ? "Snapchat" : null;
      if (!service) return null;

      if (service !== "Snapchat" && /\b(3 mois|6 mois)\b/.test(lowerName)) return null;
      const durationMatch = lowerName.match(/\b(1 an|6 mois|3 mois|2 mois|1 mois)\b/);
      const duration = durationMatch?.[1] || "1 mois";
      const prices = {
        "Snapchat|3 mois": 2000,
        "Snapchat|6 mois": 2500,
        "Netflix|1 mois": 600,
        "Netflix|2 mois": 1100,
        "Spotify|1 mois": 800,
        "Crunchyroll|1 mois": 500,
        "Crunchyroll|1 an": 3000,
        "Spotify|1 an": 4000
      };
      const price = prices[`${service}|${duration}`];
      if (price === undefined) return null;
      return {
        name: service === "Snapchat" ? "Snapchat+" : service === "Netflix" ? "Netflix Premium" : service === "Spotify" ? "Spotify Family" : "Crunchyroll Mega Fan",
        service,
        duration,
        price
      };
    }

    function renewOrder(orderIndex) {
      const order = loadedOrders[orderIndex];
      if (!order) return;
      const offer = normalizeRenewalOffer(order.renewal_offer);
      if (!offer) {
        showToast("Cette offre de renouvellement n’est plus disponible.");
        return;
      }
      const renewedItems = [];
      (Array.isArray(order.items) ? order.items : []).forEach(item => {
        const renewed = renewalCartItem(item);
        const quantity = Math.min(Math.max(Number(item?.quantity || 1), 1), 20);
        if (renewed && renewed.price > 0) {
          for (let index = 0; index < quantity; index += 1) renewedItems.push({ ...renewed });
        }
      });
      if (renewedItems.length === 0) {
        showToast("Impossible de reconstruire cette commande.");
        return;
      }
      cart = renewedItems;
      setRenewalOrderId(String(order.order_id || order.id || ""));
      setRenewalOffer(offer);
      clearPromo();
      updateCart();
      setCheckoutStep(1);
      showRoute("cart");
      showToast("Remise fidélité appliquée au renouvellement");
    }

    function activeNetflixLogin(orderId, inventoryId) {
      const key = JSON.stringify([orderId, inventoryId]);
      const request = netflixLoginRequests.get(key);
      if (request && Date.parse(request.expires_at) > Date.now()) return request;
      netflixLoginRequests.delete(key);
      return null;
    }

    async function requestNetflixCode(button) {
      if (button.disabled) return;
      const orderId = button.dataset.orderId;
      const inventoryId = button.dataset.inventoryId;
      const key = JSON.stringify([orderId, inventoryId]);
      const revision = authRevision;
      const stillViewingOrder = () => revision === authRevision && activeRoute === "order" && button.isConnected;
      const resultContainer = button.closest("[data-netflix-code-control]").querySelector(".netflix-code-result");
      const requestCode = loginRequestId => apiRequest("/get-netflix-otp", {
        method: "POST",
        body: JSON.stringify({
          order_id: orderId, inventory_id: inventoryId || undefined, login_request_id: loginRequestId,
        }),
      });
      button.disabled = true;
      resultContainer.textContent = t("Recherche du code…");
      resultContainer.classList.remove("hidden");
      try {
        let login = activeNetflixLogin(orderId, inventoryId);
        if (!login) {
          login = await requestCode();
          if (!stillViewingOrder()) return;
          if (!login?.request_id || !Number.isFinite(Date.parse(login.expires_at))) {
            throw new Error("Impossible de récupérer le code Netflix.");
          }
          netflixLoginRequests.set(key, login);
        }
        const expiresAt = Date.parse(login.expires_at);
        resultContainer.innerHTML = `
          <p>${escapeHTML(t("Demande maintenant un nouveau code sur Netflix. Il s’affichera ici automatiquement."))}</p>
          <a class="mt-3 inline-flex min-h-11 items-center rounded-lg bg-[#E50914] px-4 font-bold text-white" href="https://www.netflix.com/login" target="_blank" rel="noopener noreferrer">${escapeHTML(t("Ouvrir Netflix"))}</a>`;

        let result;
        while (stillViewingOrder()) {
          if (Date.now() >= expiresAt) {
            throw Object.assign(new Error(), { code: "NETFLIX_LOGIN_EXPIRED" });
          }
          try {
            result = await requestCode(login.request_id);
            break;
          } catch (error) {
            if (error.code !== "NETFLIX_CODE_PENDING") throw error;
            if (!stillViewingOrder()) return;
            const timeRemaining = expiresAt - Date.now();
            // Leave room for the five-requests-per-minute server limit, including preparation.
            if (timeRemaining > 0) await new Promise(resolve => window.setTimeout(resolve, Math.min(16_000, timeRemaining)));
          }
        }
        if (!stillViewingOrder()) return;
        netflixLoginRequests.delete(key);
        let safeLink = "";
        if (result?.link) {
          try {
            const parsedLink = new URL(result.link);
            if (parsedLink.protocol === "https:" && /(^|\.)netflix\.com$/i.test(parsedLink.hostname)) safeLink = parsedLink.href;
          } catch {}
        }
        if (!result?.code && !safeLink) throw new Error("Aucun code Netflix récent n’a été trouvé.");
        resultContainer.innerHTML = `
          ${result.code ? `<p>Code Netflix : <strong class="ml-2 font-title text-xl tracking-[0.2em]">${escapeHTML(result.code)}</strong></p>` : ""}
          ${safeLink ? `<a class="mt-3 inline-flex min-h-11 items-center rounded-lg bg-[#E50914] px-4 font-bold text-white" href="${escapeHTML(safeLink)}" target="_blank" rel="noopener noreferrer">Ouvrir le lien Netflix</a>` : ""}`;
        resultContainer.classList.remove("hidden");
      } catch (error) {
        if (!stillViewingOrder()) return;
        if (error.code === "NETFLIX_LOGIN_EXPIRED") {
          netflixLoginRequests.delete(key);
          resultContainer.textContent = t("La demande Netflix a expiré. Clique à nouveau sur « Obtenir le code ».");
        } else {
          resultContainer.textContent = t(error.message || "Impossible de récupérer le code Netflix.");
        }
        resultContainer.classList.remove("hidden");
      } finally {
        if (stillViewingOrder()) button.disabled = false;
      }
    }

    const netflixConnectionGuide = document.getElementById("netflix-connection-guide");
    const closeNetflixConnectionGuide = () => {
      if (netflixConnectionGuide?.open) netflixConnectionGuide.close();
    };

    function openNetflixConnectionGuide() {
      if (!netflixConnectionGuide) return;
      netflixConnectionGuide.showModal();
      document.getElementById("netflix-guide-close")?.focus();
    }

    document.getElementById("netflix-guide-close")?.addEventListener("click", closeNetflixConnectionGuide);
    document.getElementById("netflix-guide-understood")?.addEventListener("click", closeNetflixConnectionGuide);
    netflixConnectionGuide?.addEventListener("click", event => {
      if (event.target === netflixConnectionGuide) closeNetflixConnectionGuide();
    });

    const reviews = createReviews({ apiRequest, escapeHTML, getAuthRevision: () => authRevision, showToast });

    async function loadMyOrders() {
      const container = document.getElementById("my-orders-content");
      if (!container) return;
      if (!currentUser) {
        if (sessionCheckPending) {
          container.innerHTML = `<div class="rounded-2xl border border-black/10 bg-white p-8 text-center shadow-soft" role="status"><i class="fa-solid fa-spinner fa-spin text-2xl text-aura" aria-hidden="true"></i><p class="mt-3 text-sm text-black/55">${t("Restauration de ta connexion…")}</p></div>`;
          return;
        }
        container.innerHTML = `
          <div class="rounded-2xl border border-black/10 bg-white p-8 text-center shadow-soft">
            <h2 class="font-title text-xl font-bold">Connecte-toi pour voir tes commandes</h2>
            <button type="button" class="route-link mt-5 min-h-11 rounded-xl bg-aura px-5 font-title text-sm font-bold text-white" data-route="login">Se connecter</button>
          </div>`;
        container.querySelector(".route-link").addEventListener("click", event => showRoute(event.currentTarget.dataset.route));
        return;
      }

      container.innerHTML = `
        <div class="rounded-2xl border border-black/10 bg-white p-8 text-center shadow-soft">
          <i class="fa-solid fa-spinner fa-spin text-2xl text-aura" aria-hidden="true"></i>
          <p class="mt-3 text-sm text-black/55">Chargement de tes commandes…</p>
        </div>`;
      try {
        const result = await apiRequest("/my-orders");
        const orders = prioritizeOrder(Array.isArray(result.orders) ? result.orders : [], highlightedOrderId);
        if (orders.length === 0) {
          container.innerHTML = `
            <div class="rounded-2xl border border-black/10 bg-white p-8 text-center shadow-soft">
              <span class="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-black/5 text-xl text-black/60"><i class="fa-solid fa-box-open" aria-hidden="true"></i></span>
              <h2 class="mt-5 font-title text-xl font-bold">Aucune commande confirmée</h2>
              <p class="mt-2 text-sm text-black/60">Tes commandes payées apparaîtront ici.</p>
              <button type="button" class="route-link mt-6 min-h-11 rounded-xl bg-aura px-5 font-title text-sm font-bold text-white" data-route="products">Voir les offres</button>
            </div>`;
          container.querySelector(".route-link").addEventListener("click", event => showRoute(event.currentTarget.dataset.route));
          return;
        }

        loadedOrders = orders;
        const reviewableOrder = orders.find(isDeliveredOrder);
        container.innerHTML = `<div class="grid gap-5">${orders.map((order, orderIndex) => {
          const expirationDate = order.expires_at ? new Date(order.expires_at) : null;
          const hasValidExpiration = expirationDate && !Number.isNaN(expirationDate.getTime());
          const isExpired = hasValidExpiration && expirationDate.getTime() <= Date.now();
          const items = Array.isArray(order.items) ? order.items : [];
          const itemNames = items
            .map(item => escapeHTML(localizedSubscriptionName(item.name || item.service || t("Abonnement"))))
            .join(" · ");
          const orderItems = items.map(item => {
            const presentation = orderItemPresentation(item);
            const quantity = Math.max(1, Number(item?.quantity || 1));
            const itemName = localizedSubscriptionName(item.name || item.service || t("Abonnement"));
            return `
              <div class="flex items-center gap-3 rounded-xl border border-black/10 bg-ivory p-3">
                <span class="grid h-11 w-11 shrink-0 place-items-center rounded-xl ${presentation.background}"><img src="${presentation.icon}" alt="${presentation.label}" class="h-6 w-8 object-contain"></span>
                <div class="min-w-0 flex-1"><p class="text-[10px] font-bold uppercase tracking-[0.12em] text-black/60">Service commandé</p><p class="mt-1 truncate font-title text-sm font-bold">${escapeHTML(itemName)}</p></div>
                ${quantity > 1 ? `<span class="rounded-full bg-white px-3 py-1 text-xs font-bold">×${formatLocalizedNumber(quantity)}</span>` : ""}
              </div>`;
          }).join("");
          const hasNetflix = items.some(item => String(item.name || item.service || "").toLowerCase().includes("netflix"));
          const assignedAccounts = Array.isArray(order.accounts) && order.accounts.length > 0
            ? order.accounts
            : order.account
              ? [order.account]
              : [];
          const waitingForStock = Boolean(order.waiting_for_stock) ||
            (order.status === "pending" && order.payment_status === "paid" && hasNetflix && assignedAccounts.length === 0);
          const status = isExpired
            ? { label: "Expiré", style: "bg-red-100 text-red-800" }
            : waitingForStock
            ? { label: "En attente de stock", style: "bg-amber-100 text-amber-800" }
            : ["active", "completed"].includes(order.status)
              ? { label: "Activé", style: "bg-green-100 text-green-800" }
              : { label: "Activation en cours", style: "bg-[#FBF4E9] text-[#8A632E]" };
          const orderId = escapeHTML(order.order_id || order.id || "");
          const isCurrentOrder = Boolean(highlightedOrderId) && String(order.order_id || order.id || "") === highlightedOrderId;
          const date = order.created_at
            ? formatLocalizedDate(order.created_at, { dateStyle: "medium", timeStyle: "short" })
            : "";
          const expiration = hasValidExpiration
            ? formatLocalizedDate(expirationDate, { dateStyle: "long", ...(order.subscription_starts_on && { timeZone: "Africa/Algiers" }) })
            : t("Définie après l’activation");
          const canGetNetflixCode = hasNetflix && assignedAccounts.length > 0 && !waitingForStock &&
            !["completed", "cancelled"].includes(order.status) && order.payment_status === "paid" && !isExpired;
          const renewalOffer = normalizeRenewalOffer(order.renewal_offer);
          const canRenew = Boolean(renewalOffer);
          const account = assignedAccounts.map((assignedAccount, accountIndex) => `
            <div class="mt-5 rounded-xl bg-green-50 p-4 text-sm text-green-900">
              <p class="font-title font-bold">${assignedAccounts.length > 1 ? `${t("Accès attribué")} ${formatLocalizedNumber(accountIndex + 1)}` : t("Accès attribué")}</p>
              ${assignedAccount.email ? `<p class="mt-2">E-mail : <strong>${escapeHTML(assignedAccount.email)}</strong></p>` : ""}
              ${assignedAccount.profile_name ? `<p>Profil : <strong>${escapeHTML(assignedAccount.profile_name)}</strong></p>` : ""}
              ${assignedAccount.profile_pin ? `<p>PIN : <strong>${escapeHTML(assignedAccount.profile_pin)}</strong></p>` : ""}
            </div>`).join("");
          const netflixCodeButtons = canGetNetflixCode
            ? assignedAccounts.map((assignedAccount, accountIndex) => {
              const inventoryId = assignedAccount.id || "";
              const profileLabel = assignedAccounts.length > 1 ? ` · ${t("Profil")} ${formatLocalizedNumber(accountIndex + 1)}` : "";
              return `<div data-netflix-code-control class="min-w-0 max-w-full">
                <button type="button" class="get-netflix-code min-h-11 rounded-xl bg-[#E50914] px-5 font-title text-sm font-bold text-white transition hover:bg-[#B8070F] disabled:cursor-wait disabled:opacity-70" data-order-id="${orderId}" data-inventory-id="${escapeHTML(inventoryId)}"><i class="fa-solid fa-key mr-2" aria-hidden="true"></i>${escapeHTML(t("Obtenir le code") + profileLabel)}</button>
                <div class="netflix-code-result mt-2 hidden rounded-xl bg-[#FFF1F2] p-4 text-sm text-[#8F0A16]" role="status" aria-live="polite"></div>
              </div>`;
            }).join("")
            : "";
          const netflixGuideButton = hasNetflix
            ? `<button type="button" class="open-netflix-guide min-h-11 rounded-xl border border-[#E50914]/35 bg-red-50 px-5 font-title text-sm font-bold text-[#B8070F] transition hover:border-[#E50914] hover:bg-red-100"><i class="fa-regular fa-circle-question mr-2" aria-hidden="true"></i>${t("Comment se connecter ?")}</button>`
            : "";
          const manualActivationForms = order.payment_status === "paid" && !isExpired &&
            !["active", "completed"].includes(order.status)
            ? items.filter(item => {
                const name = String(item.name || item.service || "").toLowerCase();
                return (name.includes("spotify") || name.includes("crunchyroll")) &&
                  !item.client_credentials_submitted;
              }).map(item => {
                const name = String(item.name || item.service || "").toLowerCase();
                const service = name.includes("spotify") ? "spotify" : "crunchyroll";
                const label = service === "spotify" ? "Spotify" : "Crunchyroll";
                return `
                  <form class="activation-credentials-form mt-5 rounded-2xl border border-black/10 bg-[#FBF4E9] p-5" data-order-id="${orderId}" data-service="${service}">
                    <h3 class="font-title text-sm font-bold">Finaliser l’activation ${label}</h3>
                    <p class="mt-1 text-xs leading-5 text-black/55">Utilise un mot de passe temporaire unique. Il sera chiffré côté serveur puis supprimé après l’activation.</p>
                    <div class="mt-4 grid gap-3 sm:grid-cols-2">
                      <label class="text-xs font-bold">E-mail du compte
                        <input name="email" type="email" required autocomplete="username" class="mt-2 min-h-11 w-full rounded-xl border border-black/15 bg-white px-4 text-sm font-normal outline-none focus:border-aura">
                      </label>
                      <label class="text-xs font-bold">Mot de passe temporaire
                        <input name="password" type="password" required autocomplete="current-password" class="mt-2 min-h-11 w-full rounded-xl border border-black/15 bg-white px-4 text-sm font-normal outline-none focus:border-aura">
                      </label>
                      <label class="text-xs font-bold sm:col-span-2">Numéro WhatsApp
                        <input name="whatsapp" type="tel" required autocomplete="tel" value="${escapeHTML(currentUser?.user_metadata?.phone || "")}" class="mt-2 min-h-11 w-full rounded-xl border border-black/15 bg-white px-4 text-sm font-normal outline-none focus:border-aura">
                      </label>
                    </div>
                    <button type="submit" class="mt-4 min-h-11 rounded-xl bg-aura px-5 font-title text-sm font-bold text-white transition hover:bg-[#BE2E3D]">Envoyer mes informations ${label}</button>
                  </form>`;
              }).join("")
            : "";
          return `
            <article class="rounded-2xl border border-black/10 bg-white p-5 shadow-soft sm:p-7">
              <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div class="flex flex-wrap items-center gap-2"><p class="text-xs font-bold uppercase tracking-[0.12em] text-aura">${orderId}</p>${isCurrentOrder ? `<span class="rounded-full bg-red-50 px-2.5 py-1 text-[10px] font-bold uppercase text-aura">${t("Cette commande")}</span>` : ""}</div>
                  <h2 class="mt-2 font-title text-lg font-bold">${itemNames || "Commande Aura Stream"}</h2>
                  <p class="mt-2 text-xs text-black/60">${escapeHTML(date)}</p>
                  ${order.subscription_starts_on ? `<p class="mt-2 text-sm font-semibold text-black/65" data-subscription-start>${escapeHTML(t("Début de l’abonnement le {date}", {
                    date: formatLocalizedDate(order.subscription_starts_on + "T00:00:00Z", { dateStyle: "long", timeZone: "UTC" })
                  }))}</p>` : ""}
                  <p class="mt-2 text-sm font-semibold ${isExpired ? "text-red-700" : "text-black/65"}"><i class="fa-regular fa-calendar mr-2" aria-hidden="true"></i>${order.subscription_starts_on ? escapeHTML(t("Expiration le {date}", { date: expiration })) : "Expiration : " + escapeHTML(expiration)}</p>
                </div>
                <div class="flex items-center gap-3 sm:flex-col sm:items-end">
                  ${order.payment_status === "paid" ? `<span class="rounded-full bg-green-100 px-3 py-1.5 text-xs font-bold text-green-800">${t("Paiement confirmé")}</span>` : ""}
                  <span class="rounded-full px-3 py-1.5 text-xs font-bold ${status.style}">${status.label}</span>
                  <strong class="font-title text-lg text-aura">${formatPrice(Number(order.amount || 0))}</strong>
                </div>
              </div>
              ${orderItems ? `<div class="mt-5 grid gap-3 sm:grid-cols-2">${orderItems}</div>` : ""}
              ${account}
              ${items.filter(item => String(item.name || "").toLowerCase().includes("snapchat")).map(item => `<div class="mt-5 rounded-xl bg-yellow-50 p-4 text-sm text-graphite"><p class="font-bold">${t("Ton compte Snapchat")} : <bdi>@${escapeHTML(item.snapchat_username || "")}</bdi></p><p class="mt-2">${t("Ajoute @aura-stream sur Snapchat pour recevoir ton abonnement.")}</p><a class="mt-3 inline-flex min-h-11 items-center rounded-xl bg-graphite px-4 font-bold text-white" href="https://www.snapchat.com/add/aura-stream" target="_blank" rel="noopener noreferrer">${t("Ajouter @aura-stream")}</a></div>`).join("")}
              ${manualActivationForms}
              <div class="mt-5 flex flex-wrap gap-3 border-t border-black/10 pt-5">
                ${netflixGuideButton}
                ${netflixCodeButtons}
                ${canRenew ? `<button type="button" class="renew-order min-h-11 rounded-xl border border-aura px-5 font-title text-sm font-bold text-aura transition hover:bg-aura hover:text-white" data-order-index="${orderIndex}"><i class="fa-solid fa-rotate mr-2" aria-hidden="true"></i>${t("Renouveler avec la remise fidélité")} −${formatLocalizedNumber(renewalOffer.discount_percent)} %</button>` : ""}
                ${order === reviewableOrder ? `<button type="button" class="leave-review hidden min-h-11 rounded-xl border border-black/15 px-5 font-title text-sm font-bold transition hover:border-black/35">${t("Laisser un avis")}</button>` : ""}
              </div>
            </article>`;
        }).join("")}</div>`;
        container.querySelectorAll(".renew-order").forEach(button => {
          const orderIndex = Number(button.dataset.orderIndex);
          button.addEventListener("click", () => reviews.beforeRenewal(orders[orderIndex], () => renewOrder(orderIndex)));
        });
        if (reviewableOrder) {
          container.querySelector(".leave-review").addEventListener("click", () => reviews.open(String(reviewableOrder.order_id)));
          void reviews.refresh();
        }
        container.querySelectorAll(".get-netflix-code").forEach(button => {
          button.addEventListener("click", () => requestNetflixCode(button));
        });
        container.querySelectorAll(".open-netflix-guide").forEach(button => {
          button.addEventListener("click", openNetflixConnectionGuide);
        });
        container.querySelectorAll(".activation-credentials-form").forEach(form => {
          form.addEventListener("submit", async event => {
            event.preventDefault();
            if (!form.reportValidity()) return;
            const button = form.querySelector('button[type="submit"]');
            const originalLabel = button.textContent;
            button.disabled = true;
            button.textContent = "Envoi sécurisé…";
            const data = new FormData(form);
            try {
              await apiRequest("/client-credentials", {
                method: "POST",
                body: JSON.stringify({
                  order_id: form.dataset.orderId,
                  service: form.dataset.service,
                  email: String(data.get("email") || "").trim(),
                  password: String(data.get("password") || ""),
                  whatsapp: String(data.get("whatsapp") || "").trim()
                })
              });
              showToast("Informations transmises en toute sécurité");
              await loadMyOrders();
            } catch (error) {
              showToast(error.message || "Impossible d’envoyer les informations");
              button.disabled = false;
              button.textContent = originalLabel;
            }
          });
        });
      } catch (error) {
        container.innerHTML = `
          <div class="rounded-2xl border border-red-200 bg-red-50 p-8 text-center text-red-800">
            <h2 class="font-title text-lg font-bold">Impossible de charger les commandes</h2>
            <p class="mt-2 text-sm">${escapeHTML(error.message || "Réessaie dans quelques instants.")}</p>
          </div>`;
      }
    }

    function showToast(message) {
      toastMessage.textContent = t(message);
      toast.classList.add("toast-show");
      window.clearTimeout(showToast.timeout);
      showToast.timeout = window.setTimeout(() => toast.classList.remove("toast-show"), 2600);
    }

    function setPromoFeedback(message = "", isError = false) {
      const feedback = document.getElementById("promo-feedback");
      const feedbackMessage = document.getElementById("promo-feedback-message");
      const removeButton = document.getElementById("promo-remove");
      if (!feedback || !feedbackMessage || !removeButton) return;
      feedback.classList.toggle("hidden", !message);
      feedback.classList.toggle("flex", Boolean(message));
      feedback.classList.toggle("text-red-700", Boolean(message) && isError);
      feedback.classList.toggle("text-green-700", Boolean(message) && !isError);
      feedbackMessage.textContent = t(message);
      removeButton.classList.toggle("hidden", !activePromo);
    }

    function clearPromo(message = "") {
      activePromo = null;
      promoValidation = null;
      const input = document.getElementById("promo-code");
      if (input) input.value = "";
      syncPromoButton();
      setPromoFeedback(message);
    }

    function syncPromoButton() {
      const button = document.getElementById("promo-apply");
      const code = document.getElementById("promo-code").value.trim().toUpperCase();
      const checking = promoValidation?.code === code;
      button.disabled = Boolean(activeRenewalOffer) || checking;
      button.textContent = t(checking ? "Vérification…" : "Appliquer");
    }

    function promoItems() {
      return cart.map(item => ({ name: apiProductName(item), quantity: 1 }));
    }

    async function applyPromoCode() {
      const input = document.getElementById("promo-code");
      const code = String(input?.value || "").trim().toUpperCase();
      if (renewalOrderId && activeRenewalOffer) {
        setPromoFeedback("La remise fidélité ne peut pas être cumulée avec un code promo.", true);
        return;
      }
      if (!currentUser) {
        setPromoFeedback("Connecte-toi pour utiliser un code promo.", true);
        showRoute("login");
        return;
      }
      if (!cart.length) {
        setPromoFeedback("Ajoute d’abord un abonnement au panier.", true);
        return;
      }
      if (!code) {
        setPromoFeedback("Saisis un code promo.", true);
        return;
      }
      const items = promoItems();
      const composition = JSON.stringify(items);
      if (promoValidation?.code === code && promoValidation.composition === composition) return;
      const revision = authRevision;
      const attempt = { code, composition };
      promoValidation = attempt;
      syncPromoButton();
      const ownsResult = () => promoValidation === attempt && revision === authRevision
        && input.value.trim().toUpperCase() === code && JSON.stringify(promoItems()) === composition;
      try {
        const result = await apiRequest("/validate-promo", {
          method: "POST",
          body: JSON.stringify({ code, items })
        });
        if (!ownsResult()) return;
        const discountAmount = Number(result.discount_amount || 0);
        activePromo = {
          code,
          composition,
          subtotal: Number(result.subtotal || 0),
          discount_amount: discountAmount,
          total: Number(result.total || 0)
        };
        if (input) input.value = code;
        updateCart();
        if (activePromo) setPromoFeedback(`${code} appliqué : −${formatPrice(discountAmount)}`);
      } catch (error) {
        if (!ownsResult()) return;
        activePromo = null;
        updateCart();
        setPromoFeedback(error.message || "Ce code promo n’est pas valide.", true);
      } finally {
        if (promoValidation === attempt) {
          promoValidation = null;
          syncPromoButton();
        }
      }
    }

    // Where keyboard and screen reader users land after a view change: the
    // section asked for (its heading if it has one), else the visible <h1> of
    // the view. Only headings and sections get tabindex="-1", so they take
    // focus without joining the Tab order.
    function routeFocusTarget(view, scrollTarget) {
      const section = scrollTarget ? document.getElementById(scrollTarget) : null;
      const candidates = section
        ? [section.querySelector("h1, h2, h3"), section]
        : [...view.querySelectorAll("h1")];
      const target = candidates.find(element => element?.getClientRects().length);
      if (!target) return null;
      if (!target.matches("a[href], button, input, select, textarea, [tabindex]")) target.setAttribute("tabindex", "-1");
      return target;
    }

    function showRoute(route, scrollTarget, { replace = false, focus = false } = {}) {
      if (!routeNames.has(route)) route = "home";
      const focusBefore = document.activeElement;
      if (activeRoute === "partner" && route !== "partner") partnerUI?.close();
      if (route !== "login") {
        recoveryRequested = false;
        capturedRecoveryToken = null;
        recoveryVersion += 1;
      }
      if (route === "products") applyProductFilter("all");
      if (route === "login" && !recoveryRequested) showAuthPanel("signin");
      if (route === "admin" && currentUser && currentUser.is_admin !== true) {
        showToast("Accès administrateur requis");
        route = "home";
      }
      const selected = document.querySelector(`[data-view="${route}"]`) || document.querySelector('[data-view="home"]');
      views.forEach(view => view.classList.toggle("hidden", view !== selected));
      navLinks.forEach(link => {
        const isCurrent = link.dataset.route === route && !link.dataset.scroll;
        link.setAttribute("aria-current", isCurrent ? "page" : "false");
      });
      setMobileMenuOpen(false);
      activeRoute = route;
      document.body.dataset.route = route;
      const landing = landingRoutes[route];
      const content = contentRoutes[route];
      const homePath = localizedPath("/", routeLanguage);
      let nextUrl = landing ? localizedPath(landing.path, routeLanguage) : content?.path || homePath;
      if (!landing && !content && route !== "home") {
        nextUrl += route === "login" && recoveryRequested ? recoveryRouteHash : `#${route}`;
      }
      if (scrollTarget && (landing || content || route === "home")) nextUrl += `#${scrollTarget}`;
      const changedUrl = new URL(nextUrl, window.location.origin).href !== window.location.href;
      const updateHistory = replace || !changedUrl ? "replaceState" : "pushState";
      const recoveryId = recoveryRequested ? window.history.state?.recoveryId : undefined;
      window.history[updateHistory]({ route, scrollTarget, recoveryId }, "", nextUrl);
      renderedLocation = window.location.href;
      updateRouteMetadata(route);
      updateCrawlableLinks(route);
      updateMobileCartBar();

      if (route !== "cart") recordCheckoutView();
      if (route === "landing-netflix") void refreshNetflixAvailability();
      if (route === "order") loadMyOrders();
      if (route === "partner") void partnerUI.open();
      if (route === "cart") setCheckoutStep(1);
      if (route === "admin" && currentUser?.is_admin === true) loadAdminDashboard();

      // Move focus on an explicit navigation (link, Back, Forward), or when the
      // focused control was just hidden with its view or the mobile menu. A
      // page load keeps focus where the browser put it.
      const focusLost = focusBefore && focusBefore !== document.body && !focusBefore.getClientRects().length;
      if (focus || focusLost) routeFocusTarget(selected, scrollTarget)?.focus({ preventScroll: true });

      if (scrollTarget) {
        requestAnimationFrame(() => {
          const target = document.getElementById(scrollTarget);
          if (target) target.scrollIntoView({ behavior: scrollMotion(), block: "start" });
        });
      } else {
        window.scrollTo({ top: 0, behavior: scrollMotion() });
      }
    }

    document.getElementById("skip-to-content").addEventListener("click", event => {
      event.preventDefault();
      const main = document.getElementById("main-content");
      main.focus({ preventScroll: true });
      main.scrollIntoView({ block: "start", behavior: "instant" });
    });

    document.addEventListener("click", event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const languageLink = event.target.closest("a[data-seo-language]");
      if (languageLink && seoRoutes[activeRoute]) {
        event.preventDefault();
        setLanguage(languageLink.dataset.seoLanguage);
        return;
      }
      const link = event.target.closest(".route-link");
      if (!link) return;
      event.preventDefault();
      showRoute(link.dataset.route, link.dataset.scroll, { focus: true });
      if (link.dataset.authPanelTarget) showAuthPanel(link.dataset.authPanelTarget);
    });

    document.getElementById("home-tracking-example-button")?.addEventListener("click", () => {
      const example = document.getElementById("order-tracking-example");
      if (!example) return;
      example.classList.remove("tracking-example-highlight");
      requestAnimationFrame(() => {
        example.classList.add("tracking-example-highlight");
        example.scrollIntoView({ behavior: scrollMotion(), block: "center" });
        example.focus({ preventScroll: true });
      });
      window.setTimeout(() => example.classList.remove("tracking-example-highlight"), 1400);
    });

    function showLocationRoute(event) {
      if (event?.type === "hashchange" && renderedLocation === window.location.href) return;
      const nextLocale = splitLocalizedPath(window.location.pathname);
      if (nextLocale.language !== routeLanguage && nextLocale.path !== "/legal") {
        routeLanguage = nextLocale.language;
        setLanguage(routeLanguage, { persist: false, announce: false });
      }
      captureRecoveryLocation();
      const fragment = window.location.hash.slice(1);
      const scrollTarget = window.history.state?.scrollTarget || (document.getElementById(fragment) ? fragment : undefined);
      // Back and Forward (popstate, hashchange) move focus like a link; the
      // first render on page load (no event) does not.
      showRoute(recoveryRequested ? "login" : routeFromLocation(), scrollTarget, { replace: true, focus: Boolean(event) });
      if (recoveryRequested) void openPasswordRecovery();
    }
    window.addEventListener("hashchange", showLocationRoute);
    window.addEventListener("popstate", showLocationRoute);

    function setMobileMenuOpen(open) {
      mobileToggle.setAttribute("aria-expanded", String(open));
      mobileMenu.classList.toggle("hidden", !open);
      updateMobileMenuLabel();
    }

    function updateMobileMenuLabel() {
      const expanded = mobileToggle.getAttribute("aria-expanded") === "true";
      mobileToggle.setAttribute("aria-label", t(expanded ? "Fermer le menu" : "Ouvrir le menu"));
    }

    mobileToggle.addEventListener("click", () => {
      setMobileMenuOpen(mobileToggle.getAttribute("aria-expanded") !== "true");
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented
        || mobileToggle.getAttribute("aria-expanded") !== "true") return;
      event.preventDefault();
      setMobileMenuOpen(false);
      mobileToggle.focus();
    });

    document.querySelectorAll(".duration-btn").forEach(button => {
      button.addEventListener("click", () => {
        const card = button.closest(".product-card");
        card.querySelectorAll(".duration-btn").forEach(item => item.setAttribute("aria-pressed", "false"));
        button.setAttribute("aria-pressed", "true");
        renderPartnerPrices();
      });
    });

    function applyProductFilter(filter) {
      document.querySelectorAll(".filter-btn").forEach(button => {
        button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
      });
      document.querySelectorAll("#product-grid .product-card").forEach(card => {
        card.classList.toggle("hidden", filter !== "all" && card.dataset.service !== filter);
      });
    }

    document.querySelectorAll(".filter-btn").forEach(button => {
      button.addEventListener("click", () => applyProductFilter(button.dataset.filter));
    });

    function addItemToCart(item, button) {
      setRenewalOrderId(null);
      cart.push(item);
      void funnel.track("add_to_cart", [item.service]);
      clearPromo();
      updateCart();
      showToast(`${item.name} ajouté au panier`);
      if (button) {
        const original = button.textContent;
        button.textContent = t("Ajouté !");
        window.setTimeout(() => {
          button.textContent = button.dataset.ctaLabel ? t(button.dataset.ctaLabel) : original;
        }, 1500);
      }
    }

    document.querySelectorAll(".add-product").forEach(button => {
      button.addEventListener("click", () => {
        const card = button.closest(".product-card");
        const activeDuration = card.querySelector('.duration-btn[aria-pressed="true"]');
        addItemToCart({
          name: card.dataset.product,
          service: card.dataset.service[0].toUpperCase() + card.dataset.service.slice(1),
          duration: activeDuration.dataset.duration,
          price: Number(activeDuration.dataset.price)
        }, button);
      });
    });

    document.querySelectorAll(".landing-add-product").forEach(button => {
      button.addEventListener("click", () => {
        addItemToCart({
          name: button.dataset.product,
          service: button.dataset.service,
          duration: button.dataset.duration,
          price: Number(button.dataset.price),
        }, button);
      });
    });

    function updateCart() {
      persistCart();
      cartCount.textContent = String(cart.length);
      const hasNetflix = cart.some(item => item.service === "Netflix");
      const hasSpotify = cart.some(item => item.service === "Spotify");
      const hasCrunchyroll = cart.some(item => item.service === "Crunchyroll");
      const hasSnapchat = cart.some(item => item.service === "Snapchat");
      const hasManualActivation = hasSpotify || hasCrunchyroll || hasSnapchat;
      document.getElementById("snapchat-activation-panel").classList.toggle("hidden", !hasSnapchat);
      for (const id of ["snapchat-username", "snapchat-friend-added"]) {
        const input = document.getElementById(id);
        input.disabled = !hasSnapchat;
        input.required = hasSnapchat;
        if (!hasSnapchat) { input.value = ""; input.checked = false; }
      }
      document.getElementById("spotify-credentials-panel").classList.toggle(
        "hidden",
        !hasSpotify
      );
      document.getElementById("crunchyroll-credentials-panel").classList.toggle(
        "hidden",
        !hasCrunchyroll
      );
      setCheckoutCredentialRequirement("spotify", hasSpotify);
      setCheckoutCredentialRequirement("crunchyroll", hasCrunchyroll);
      document.getElementById("netflix-delivery-note")?.classList.toggle("hidden", !hasNetflix);
      const customerInfoDescription = document.getElementById("customer-info-description");
      if (customerInfoDescription) {
        customerInfoDescription.textContent = hasNetflix && hasManualActivation
          ? "Ton profil Netflix sera envoyé à cette adresse. Les autres activations seront confirmées sur WhatsApp."
          : hasNetflix
            ? "Ton profil Netflix sera envoyé à cette adresse après confirmation du paiement."
            : hasManualActivation
              ? "La confirmation d’activation sera transmise à cette adresse et sur WhatsApp."
              : "Tes informations servent à rattacher la commande à ton compte et à te prévenir sur WhatsApp.";
      }
      const itemsContainer = document.getElementById("checkout-items");
      if (!itemsContainer) return;

      if (cart.length === 0) {
        itemsContainer.innerHTML = '<p class="py-8 text-center text-sm text-black/60">Ton panier est vide.</p>';
      } else {
        itemsContainer.innerHTML = cart.map((item, index) => `
          <article class="flex items-start gap-3 py-4 first:pt-0">
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-black/5 text-sm font-extrabold">${item.service[0]}</span>
            <div class="min-w-0 flex-1">
              <h3 class="truncate font-title text-sm font-bold">${item.name}</h3>
              <p class="mt-1 text-xs text-black/60">${item.duration}</p>
            </div>
            <div class="text-right">
              <p class="font-title text-sm font-extrabold">${partnerPriceHtml(item.price, partnerWins(cart.reduce((sum,line)=>sum+line.price,0)))}</p>
              <button class="remove-cart mt-1 inline-flex min-h-11 items-center text-xs font-semibold text-aura hover:underline" data-index="${index}">Supprimer</button>
            </div>
          </article>
        `).join("");
      }

      const subtotal = cart.reduce((sum, item) => sum + item.price, 0);
      if (activeRenewalOffer && Number(activeRenewalOffer.subtotal) !== subtotal) {
        setRenewalOrderId(null);
      }
      if (activePromo && (activePromo.subtotal !== subtotal || activePromo.composition !== JSON.stringify(promoItems()))) activePromo = null;
      const discount = cartSavings(subtotal);
      const total = Math.max(0, subtotal - discount);
      document.getElementById("subtotal-value").textContent = formatPrice(subtotal);
      const displayTotal = formatPrice(total);
      for (const id of ["checkout-total", "checkout-glance-total", "pay-total"]) {
        document.getElementById(id).textContent = displayTotal;
      }
      document.getElementById("checkout-review-items").innerHTML = cart.map(item =>
        `<li class="flex flex-wrap justify-between gap-x-3 gap-y-1 py-3"><bdi class="font-semibold">${escapeHTML(item.name)}</bdi><span class="text-black/65">${escapeHTML(t(item.duration))}</span></li>`
      ).join("");
      const discountRow = document.getElementById("promo-discount-row");
      const discountValue = document.getElementById("promo-discount-value");
      const discountLabel = document.getElementById("discount-label");
      discountRow?.classList.toggle("hidden", discount <= 0);
      discountRow?.classList.toggle("flex", discount > 0);
      if (discountValue) discountValue.textContent = `−${formatPrice(discount)}`;
      if (discountLabel) discountLabel.textContent = partnerWins(subtotal)
        ? t("Remise partenaire")
        : activeRenewalOffer
        ? `${t("Remise fidélité")} (−${formatLocalizedNumber(activeRenewalOffer.discount_percent)} %)`
        : t("Réduction");
      const wallet = partnerUI?.state();
      document.getElementById("checkout-wallet")?.classList.toggle("hidden",wallet?.partner_status !== "APPROVED");
      const walletButton = document.getElementById("pay-wallet-button");
      if (walletButton) walletButton.disabled = checkoutBusy || !cart.length || Number(wallet?.wallet_balance ?? -1) < total;
      const walletStatus = document.getElementById("checkout-wallet-status");
      if (walletStatus) walletStatus.textContent = wallet?.partner_status === "APPROVED"
        ? `${t("Solde disponible")} : ${formatPrice(Number(wallet.wallet_balance))}${Number(wallet.wallet_balance)<total ? " · "+t("Ton solde est insuffisant.") : ""}` : "";
      document.getElementById("promo-remove")?.classList.toggle("hidden", !activePromo);
      const promoInput = document.getElementById("promo-code");
      if (promoInput) promoInput.disabled = Boolean(activeRenewalOffer);
      syncPromoButton();
      if (activeRenewalOffer) {
        setPromoFeedback("Remise fidélité appliquée automatiquement.");
      } else if (!activePromo && document.getElementById("promo-feedback-message")?.textContent === t("Remise fidélité appliquée automatiquement.")) {
        setPromoFeedback();
      }

      document.querySelectorAll(".remove-cart").forEach(removeButton => {
        removeButton.addEventListener("click", () => {
          setRenewalOrderId(null);
          cart.splice(Number(removeButton.dataset.index), 1);
          clearPromo();
          updateCart();
          showToast("Article retiré du panier");
        });
      });
      updateMobileCartBar();
      syncCheckoutAccess();
    }

    document.getElementById("mobile-cart-button")?.addEventListener("click", () => {
      showRoute("cart");
      setCheckoutStep(1);
    });

    document.getElementById("promo-apply")?.addEventListener("click", applyPromoCode);
    document.getElementById("promo-code")?.addEventListener("input", syncPromoButton);
    document.getElementById("promo-code")?.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        applyPromoCode();
      }
    });
    document.getElementById("promo-remove")?.addEventListener("click", () => {
      clearPromo("Code promo retiré.");
      updateCart();
    });

    let currentCheckoutStep = 1;

    function renderGuestLoginLabel() {
      const button = document.querySelector('#checkout-auth-gate [data-auth-panel-target="signin"]');
      const eligible = activeRoute === "cart" && cart.length && !currentUser && !sessionCheckPending && !document.hidden;
      const variant = eligible ? funnel.guestLoginVariant() : "A";
      const label = t(variant === "B" ? "Se connecter et reprendre mon panier" : "Se connecter");
      if (button.textContent !== label) button.textContent = label;
    }

    function recordCheckoutView() {
      renderGuestLoginLabel();
      const landing = landingRoutes[activeRoute];
      if (landing) {
        void funnel.track("product_view", [landing.service]);
        return;
      }
      if (activeRoute !== "cart" || !cart.length) return;
      const products = cart.map(item => item.service);
      void funnel.track("cart_view", products);
      if (currentUser) void funnel.track(currentCheckoutStep === 2 ? "summary_view" : "customer_info", products);
      else if (!sessionCheckPending) void funnel.track("login_view", products);
    }

    function syncCheckoutAccess() {
      const requiresAuthentication = !currentUser && cart.length > 0;
      document.getElementById("checkout-auth-gate")?.classList.toggle("hidden", !requiresAuthentication);
      const glance = document.getElementById("checkout-glance");
      const showGlance = cart.length > 0 && currentCheckoutStep < 3;
      glance.classList.toggle("hidden", !showGlance);
      glance.classList.toggle("flex", showGlance);
      const glancePayment = document.getElementById("checkout-glance-payment");
      glancePayment.hidden = currentCheckoutStep === 2;
      glancePayment.classList.toggle("block", !glancePayment.hidden);
      document.querySelectorAll("[data-checkout-panel]").forEach(panel => {
        panel.classList.toggle("hidden", requiresAuthentication || Number(panel.dataset.checkoutPanel) !== currentCheckoutStep);
      });
    }

    function setCheckoutStep(step, { scroll = true, measure = true } = {}) {
      currentCheckoutStep = step;
      syncCheckoutAccess();
      if (measure) recordCheckoutView();
      document.querySelectorAll("[data-step-indicator]").forEach(indicator => {
        if (Number(indicator.dataset.stepIndicator) === step) indicator.setAttribute("aria-current", "step");
        else indicator.removeAttribute("aria-current");
      });
      if (scroll) window.scrollTo({ top: 0, behavior: scrollMotion() });
    }

    const customerForm = document.getElementById("customer-form");
    const validateCheckoutFields = bindFieldValidation(customerForm);
    customerForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (checkoutProfileSubmit) return;
      const invalidField = validateCheckoutFields();
      if (invalidField) {
        invalidField.focus();
        return;
      }
      if (!currentUser) {
        showToast("Connecte-toi avant de continuer");
        showRoute("login");
        setAuthFeedback("Connecte-toi pour associer cette commande à ton compte.");
        return;
      }
      if (cart.length === 0) {
        showToast("Ton panier est vide");
        showRoute("products");
        return;
      }
      const revision = authRevision;
      const submit = document.getElementById("to-payment");
      const exposureId = funnel.guestLoginExposureId();
      const attempt = saveCheckoutProfile({ quiet: true });
      checkoutProfileSubmit = attempt;
      submit.disabled = true;
      const profileSaved = await attempt;
      if (checkoutProfileSubmit !== attempt) return;
      checkoutProfileSubmit = null;
      submit.disabled = false;
      if (revision !== authRevision || activeRoute !== "cart" || !cart.length) return;
      if (!profileSaved) {
        funnel.trackGuestLoginError("guest_login_checkout_error", exposureId);
        showToast(profileSaveStatus?.textContent || "Impossible d’enregistrer ces informations.");
        return;
      }
      if (lastSavedProfile !== JSON.stringify(checkoutProfileData())) return;
      setCheckoutStep(2);
      document.getElementById("checkout-review-title").focus({ preventScroll: true });
    });

    document.getElementById("back-to-information").addEventListener("click", () => {
      setCheckoutStep(1);
      document.getElementById("checkout-info-title").focus({ preventScroll: true });
    });

    async function payCheckout(event, wallet = false) {
      const button = event.currentTarget;
      if (checkoutBusy) return;
      if (!currentUser) {
        showRoute("login");
        setAuthFeedback("Connecte-toi pour lancer le paiement.");
        return;
      }
      if (cart.length === 0) {
        showToast("Ton panier est vide");
        showRoute("products");
        return;
      }
      const invalidField = validateCheckoutFields();
      if (invalidField) {
        setCheckoutStep(1);
        invalidField.focus();
        return;
      }
      const originalLabel = button.innerHTML;
      const revision = authRevision;
      const exposureId = funnel.guestLoginExposureId();
      checkoutBusy = true;
      button.disabled = true;
      button.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2" aria-hidden="true"></i>Préparation…';
      try {
        const orderPayload = {
          items: cart.map(item => ({ name: apiProductName(item), quantity: 1 })),
          promo_code: activePromo?.code || undefined,
          customer_whatsapp: document.getElementById("customer-whatsapp")?.value.trim() || undefined,
          activation_credentials: checkoutActivationCredentials(),
          snapchat_username: cart.some(item => item.service === "Snapchat") ? document.getElementById("snapchat-username").value.trim() : undefined,
          snapchat_friend_added: cart.some(item => item.service === "Snapchat") ? document.getElementById("snapchat-friend-added").checked : undefined,
          renewal_order_id: renewalOrderId || undefined
        };
        if (!wallet && !partnerUI.state()) await partnerUI.refresh().catch(()=>null);
        if (revision !== authRevision) return;
        const isPartner = partnerUI.state()?.partner_status === "APPROVED";
        const subtotal = cart.reduce((sum,item)=>sum+item.price,0);
        const expected = subtotal-cartSavings(subtotal);
        const fingerprint = await checkoutPayloadFingerprint({...orderPayload,wallet});
        if (revision !== authRevision) return;
        if (isPartner) {
          const keyName = "aura_partner_checkout_attempt";
          let existing;
          try {existing=JSON.parse(sessionStorage.getItem(keyName)||"null");} catch {}
          const identity=currentUser.id || currentUser.email;
          const attempt=existing?.fingerprint===fingerprint && existing?.identity===identity
            ? existing : {identity,fingerprint,key:crypto.randomUUID(),expected};
          sessionStorage.setItem(keyName,JSON.stringify(attempt));
          Object.assign(orderPayload,{checkout_key:attempt.key,expected_total:attempt.expected,payment_method:wallet ? "wallet" : "slickpay"});
        }
        let order;
        if (!isPartner && pendingPaymentAttempt?.fingerprint === fingerprint && pendingPaymentAttempt.orderId) {
          activeOrderId = pendingPaymentAttempt.orderId;
        } else {
          orderPayload.checkout_journey_id = funnel.id();
          order = await apiRequest("/create-order", {
            method: "POST",
            body: JSON.stringify(orderPayload)
          });
          if (revision !== authRevision) return;
          activeOrderId = order.order_id || order.id;
          if (activeOrderId) pendingPaymentAttempt = { fingerprint, orderId: activeOrderId };
        }
        if (!activeOrderId) throw new Error("La commande n’a pas reçu d’identifiant.");
        sessionStorage.setItem("aura_order_id", activeOrderId);

        if (wallet) {
          if (order?.payment_status !== "paid") throw new Error(t("Paiement portefeuille non confirmé."));
          sessionStorage.removeItem("aura_partner_checkout_attempt");
          highlightedOrderId=activeOrderId;
          clearCheckoutCredentialPasswords();
          cart=[];
          funnel.reset();
          activePromo=null;
          setRenewalOrderId(null);
          setRenewalOffer(null);
          updateCart();
          void partnerUI.refresh({force:true}).catch(()=>undefined);
          showRoute("order");
          showToast("Commande réglée avec ton portefeuille.");
          return;
        }

        const invoice = await apiRequest("/create-invoice", {
          method: "POST",
          body: JSON.stringify({ order_id: activeOrderId })
        });
        if (revision !== authRevision) return;
        if (!invoice?.payment_url) throw new Error("Le prestataire de paiement n’a pas renvoyé de lien.");
        clearCheckoutCredentialPasswords();
        window.location.assign(invoice.payment_url);
      } catch (error) {
        if (revision !== authRevision) return;
        funnel.trackGuestLoginError("guest_login_checkout_error", exposureId);
        reportClientError({
          event: "checkout",
          message: error instanceof Error ? error.message : "Checkout preparation failed",
          source: "payment",
        });
        showToast(error.message || "Impossible de préparer le paiement");
        if (error?.code?.startsWith("PARTNER_") || error?.code === "WALLET_INSUFFICIENT_BALANCE") {
          if (["PARTNER_QUOTE_CHANGED","PARTNER_QUOTE_REQUIRED","PARTNER_USE_WALLET"].includes(error.code)) {
            sessionStorage.removeItem("aura_partner_checkout_attempt");
            if (error.code==="PARTNER_USE_WALLET") setCheckoutStep(2);
          }
          void partnerUI.refresh({force:true}).catch(()=>undefined);
        }
      } finally {
        checkoutBusy = false;
        button.disabled = false;
        button.innerHTML = originalLabel;
        if (wallet) updateCart();
      }
    }
    document.getElementById("pay-button").addEventListener("click", event=>void payCheckout(event));
    document.getElementById("pay-wallet-button").addEventListener("click", event=>void payCheckout(event,true));

    function formatDateTime(value) {
      if (!value) return "—";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "—";
      return formatLocalizedDate(date, {
        dateStyle: "medium",
        timeStyle: "short"
      });
    }

    // A10: the administration code is a separate chunk, fetched the first time
    // an administrator opens the admin view. If the download fails, the next
    // attempt fetches it again.
    let adminInstance = null;
    let adminLoader = null;
    function loadAdmin() {
      adminLoader ??= import("./admin.js").then(({ createAdmin }) => {
        adminInstance = createAdmin({
          API_BASE, apiRequest, escapeHTML, formatDateTime, formatPrice,
          getAuthRevision: () => authRevision,
          getCurrentUser: () => currentUser,
          getPartnerUI: () => partnerUI,
          localizedSubscriptionName, refreshAuthSession, scrollMotion, showToast,
        });
        return adminInstance;
      }).catch(error => {
        adminLoader = null;
        throw error;
      });
      return adminLoader;
    }
    function loadAdminDashboard(options) {
      return loadAdmin().then(admin => admin.loadAdminDashboard(options), () => {
        showToast("L’administration n’a pas pu se charger. Vérifiez la connexion puis réessayez.");
      });
    }
    async function signOutCurrentSession(button) {
      interruptSessionRestore();
      if (button) button.disabled = true;
      try {
        await apiRequest("/logout", { method: "POST" });
        clearCurrentAuthSession({ redirectToLogin: false });
        sessionStorage.removeItem("aura_order_id");
        activeOrderId = "";
        showRoute("home", undefined, { replace: true });
      } catch (error) {
        // Do not pretend a persistent cookie was revoked when the server is offline.
        sessionRecovery.resume();
        showToast(error.message || "Déconnexion momentanément indisponible.");
      } finally {
        if (button) button.disabled = false;
      }
    }
    [
      document.getElementById("admin-signout"),
      document.getElementById("customer-signout"),
      ...sessionSignoutButtons
    ].filter(Boolean).forEach((button) => {
      button.addEventListener("click", (event) => {
        void signOutCurrentSession(event.currentTarget);
      });
    });

    function showAuthPanel(name) {
      document.querySelectorAll(".auth-tab").forEach(tab => {
        const selected = tab.dataset.auth === name;
        tab.setAttribute("aria-pressed", String(selected));
        tab.classList.toggle("bg-white", selected);
        tab.classList.toggle("shadow-sm", selected);
        tab.classList.toggle("text-black/65", !selected);
      });
      document.querySelectorAll("[data-auth-panel]").forEach(panel => {
        panel.classList.toggle("hidden", panel.dataset.authPanel !== name);
      });
      document.getElementById("forgot-password-link")?.classList.toggle("hidden", name !== "signin");
    }

    function showRecoveryUnavailable() {
      capturedRecoveryToken = null;
      window.history.replaceState({ route: "login" }, "", window.location.href);
      showAuthPanel("forgot");
      setAuthFeedback("Le lien de réinitialisation est invalide ou expiré.");
    }

    async function openPasswordRecovery() {
      const token = capturedRecoveryToken?.token_hash;
      const expectedId = window.history.state?.recoveryId;
      if (!token && !expectedId) {
        showRecoveryUnavailable();
        return;
      }
      const version = ++recoveryVersion;
      const current = () => version === recoveryVersion && recoveryRequested;
      showAuthPanel("recovery-check");
      const retry = document.getElementById("retry-recovery");
      retry.hidden = true;
      setAuthFeedback("Vérification du lien de réinitialisation…", false);
      const task = recoveryCheck.then(() => {
        if (!current()) return null;
        return token
          ? apiRequest("/reset-password", { method: "PUT", body: JSON.stringify({ token_hash: token }) })
          : apiRequest("/reset-password", { cache: "no-store" });
      });
      recoveryCheck = task.catch(() => null);
      try {
        const result = await task;
        if (!current()) return;
        const id = result?.recovery_id;
        if (!id || (!token && id !== expectedId)) {
          showRecoveryUnavailable();
          return;
        }
        capturedRecoveryToken = null;
        window.history.replaceState({ route: "login", recoveryId: id }, "", window.location.href);
        showAuthPanel("reset");
        setAuthFeedback("");
      } catch (error) {
        if (!current()) return;
        if (error.code === "RECOVERY_LINK_INVALID") {
          showRecoveryUnavailable();
          return;
        }
        setAuthFeedback(error.message);
        retry.hidden = false;
      }
    }

    document.getElementById("retry-recovery").addEventListener("click", () => void openPasswordRecovery());
    document.querySelectorAll(".auth-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        if (recoveryRequested) {
          recoveryRequested = false;
          capturedRecoveryToken = null;
          recoveryVersion += 1;
          setAuthFeedback("");
          showRoute("login", undefined, { replace: true });
        }
        showAuthPanel(tab.dataset.auth);
      });
    });
    document.getElementById("forgot-password-link")?.addEventListener("click", () => showAuthPanel("forgot"));
    document.getElementById("back-to-signin-from-forgot")?.addEventListener("click", () => showAuthPanel("signin"));

    document.querySelectorAll(".faq-question").forEach(button => {
      button.addEventListener("click", () => {
        const item = button.closest(".faq-item");
        const isOpen = item.dataset.open === "true";
        item.dataset.open = String(!isOpen);
        button.setAttribute("aria-expanded", String(!isOpen));
      });
    });

    function normalizeSearch(value) {
      const normalized = value
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .toLowerCase();
      return normalized
        .split(/\s+/)
        .map(token => token.startsWith("ال") && token.length > 3 ? token.slice(2) : token)
        .join(" ");
    }

    const faqSearch = document.getElementById("faq-search");
    const faqList = document.getElementById("faq-list");
    const faqEmpty = document.getElementById("faq-empty");
    const faqStatus = document.getElementById("faq-status");
    let faqAnnouncement = 0;

    function filterFaq(term) {
      const tokens = normalizeSearch(term).split(/\s+/).filter(token => token.length > 1);
      let shown = 0;
      document.querySelectorAll(".faq-item").forEach(item => {
        const haystack = normalizeSearch(`${item.textContent} ${item.dataset.keywords}`);
        const hidden = tokens.length > 0 && !tokens.every(token => haystack.includes(token));
        item.classList.toggle("hidden", hidden);
        if (!hidden) shown += 1;
      });
      const empty = shown === 0;
      faqList.classList.toggle("hidden", empty);
      faqEmpty.classList.toggle("hidden", !empty);
      // Announced once typing pauses, so each keystroke does not interrupt.
      window.clearTimeout(faqAnnouncement);
      faqAnnouncement = window.setTimeout(() => {
        faqStatus.textContent = empty ? t("Aucune question trouvée.") : "";
      }, 400);
    }

    const faqCategories = [...document.querySelectorAll(".faq-category")];

    function setFaqCategoryState(term = "") {
      const selected = normalizeSearch(term);
      faqCategories.forEach(button => {
        button.setAttribute("aria-pressed", String(Boolean(selected) && normalizeSearch(button.dataset.filter || button.textContent) === selected));
      });
    }

    faqSearch.addEventListener("input", event => {
      setFaqCategoryState("");
      filterFaq(event.target.value);
    });
    document.getElementById("faq-clear").addEventListener("click", () => {
      faqSearch.value = "";
      setFaqCategoryState("");
      filterFaq("");
      faqSearch.focus();
    });
    faqCategories.forEach(button => {
      button.addEventListener("click", () => {
        const filter = button.dataset.filter || button.textContent.trim();
        faqSearch.value = button.textContent.trim();
        setFaqCategoryState(filter);
        filterFaq(filter);
      });
    });

    const forgotPasswordForm = document.getElementById("forgot-password-form");
    const validateForgotPassword = bindFieldValidation(forgotPasswordForm);
    forgotPasswordForm.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      const invalid = validateForgotPassword();
      if (invalid) {
        setAuthFeedback("");
        invalid.focus();
        return;
      }
      button.disabled = true;
      try {
        const result = await apiRequest("/forgot-password", {
          method: "POST",
          body: JSON.stringify({ email: document.getElementById("forgot-email").value.trim() })
        });
        setAuthFeedback(result.message || "Si cet email existe, un lien a été envoyé.", false);
      } catch (error) {
        if (error.status === 400 && error.originalMessage) {
          setAuthFeedback("");
          validateForgotPassword.showFieldError(document.getElementById("forgot-email"), error.originalMessage);
        } else {
          setAuthFeedback(error.message || "Impossible d'envoyer le lien.");
        }
      } finally {
        button.disabled = false;
      }
    });

    const resetPasswordForm = document.getElementById("reset-password-form");
    const validateResetPassword = bindFieldValidation(resetPasswordForm);
    resetPasswordForm.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const password = document.getElementById("reset-password").value;
      const invalid = validateResetPassword();
      if (invalid) {
        setAuthFeedback("");
        invalid.focus();
        return;
      }
      const recoveryId = window.history.state?.recoveryId;
      if (!recoveryRequested || !recoveryId) {
        setAuthFeedback("Le lien de réinitialisation est invalide ou expiré.");
        return;
      }
      const button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      button.disabled = true;
      try {
        const result = await apiRequest("/reset-password", {
          method: "POST",
          body: JSON.stringify({ recovery_id: recoveryId, password })
        });
        form.reset();
        capturedRecoveryToken = null;
        recoveryRequested = false;
        clearCurrentAuthSession({ redirectToLogin: false });
        showAuthPanel("signin");
        setAuthFeedback(result.message || "Mot de passe mis à jour. Tu peux te connecter.", false);
        window.history.replaceState({}, document.title, `${window.location.pathname}#login`);
      } catch (error) {
        if (error.code === "RECOVERY_LINK_INVALID") {
          form.reset();
          showRecoveryUnavailable();
        }
        if (error.code === "PASSWORD_COMPROMISED") {
          setAuthFeedback("");
          validateResetPassword.showFieldError(document.getElementById("reset-password"), error.originalMessage || error.message);
          return;
        }
        setAuthFeedback(error.message || "Lien de réinitialisation invalide ou expiré.");
      } finally {
        button.disabled = false;
      }
    });

    const signInForm = document.getElementById("signin-form");
    const validateSignInFields = bindFieldValidation(signInForm);
    signInForm.addEventListener("submit", async event => {
      event.preventDefault();
      const invalidField = validateSignInFields();
      if (invalidField) {
        invalidField.focus();
        return;
      }
      interruptSessionRestore();
      const form = event.currentTarget;
      const submitButton = form.querySelector('button[type="submit"]');
      const originalLabel = submitButton.textContent;
      const exposureId = cart.length ? funnel.guestLoginExposureId() : undefined;
      submitButton.disabled = true;
      submitButton.textContent = "Connexion…";
      try {
        const remember = document.getElementById("remember-me").checked;
        const result = await apiRequest("/login", {
          method: "POST",
          body: JSON.stringify({
            email: document.getElementById("signin-email").value.trim(),
            password: document.getElementById("signin-password").value,
            remember,
          })
        });
        setAccountState(result.user);
        setAuthFeedback("Connexion réussie. Tu peux maintenant finaliser ta commande.", false);
        showToast("Connexion réussie");
        if (result.partner_application_submitted) sessionStorage.removeItem("aura_partner_application");
        const partnerDestination = partnerUI.hasDepositReturn() || result.partner_application_submitted || await restorePartnerApplication(result.user);
        const nextRoute = partnerDestination ? "partner" : cart.length
          ? "cart"
          : result.user?.is_admin === true
            ? "admin"
            : "order";
        showRoute(nextRoute, undefined, { replace: true });
        if (nextRoute === "cart") setCheckoutStep(1);
      } catch (error) {
        funnel.trackGuestLoginError("guest_login_auth_error", exposureId);
        setAuthFeedback(error.message || "Connexion impossible.");
      } finally {
        submitButton.disabled = false;
        submitButton.textContent = originalLabel;
      }
    });

    document.getElementById("signup-form").addEventListener("submit", async event => {
      event.preventDefault();
      interruptSessionRestore();
      const form = event.currentTarget;
      const submitButton = form.querySelector('button[type="submit"]');
      const originalLabel = submitButton.textContent;
      submitButton.disabled = true;
      submitButton.textContent = "Création…";
      try {
        const firstName = document.getElementById("signup-first-name").value.trim();
        const lastName = document.getElementById("signup-last-name").value.trim();
        const phone = normalizeAlgerianPhone(document.getElementById("signup-phone").value);
        const email = document.getElementById("signup-email").value.trim();
        const wantsPartner = partnerUI.enabled() && document.getElementById("signup-account-type").value === "partner";
        if (wantsPartner) {
          sessionStorage.setItem("aura_partner_application",JSON.stringify({email:email.toLowerCase(),answers:partnerAnswers(form)}));
        } else {
          sessionStorage.removeItem("aura_partner_application");
        }
        const result = await apiRequest("/register", {
          method: "POST",
          body: JSON.stringify({
            email,
            password: document.getElementById("signup-password").value,
            full_name: `${firstName} ${lastName}`.trim(),
            first_name: firstName,
            last_name: lastName,
            phone,
            ...(wantsPartner ? {partner_application:partnerAnswers(form)} : {}),
          })
        });
        if (result.authenticated === true && result.user) {
          setAccountState(result.user);
          if (result.partner_application_saved) sessionStorage.removeItem("aura_partner_application");
          else if (wantsPartner) await restorePartnerApplication(result.user);
          showRoute(wantsPartner ? "partner" : "cart", undefined, { replace: true });
          if (!wantsPartner) setCheckoutStep(1);
          showToast("Compte créé");
        } else {
          setAuthFeedback("Compte créé. Vérifie ton e-mail puis connecte-toi pour continuer.", false);
          showToast("Vérifie ton e-mail");
        }
      } catch (error) {
        setAuthFeedback(error.message || "Création du compte impossible.");
      } finally {
        submitButton.disabled = false;
        submitButton.textContent = originalLabel;
      }
    });

    const signupPhoneInput = document.getElementById("signup-phone");
    const formatSignupPhone = () => {
      signupPhoneInput.value = formatAlgerianPhoneInput(signupPhoneInput.value);
    };
    signupPhoneInput.addEventListener("input", formatSignupPhone);
    signupPhoneInput.addEventListener("blur", formatSignupPhone);
    formatSignupPhone();

    document.getElementById("support-form").addEventListener("submit", event => {
      event.preventDefault();
      const name = document.getElementById("support-name").value.trim();
      const email = document.getElementById("support-email").value.trim();
      const message = document.getElementById("support-message").value.trim();
      const text = getLanguage() === "ar"
        ? `مرحباً Aura Stream،\n\nالاسم: ${name}\nالبريد الإلكتروني: ${email}\n\nطلبي:\n${message}`
        : getLanguage() === "en"
          ? `Hello Aura Stream,\n\nName: ${name}\nEmail: ${email}\n\nMy request:\n${message}`
          : `Bonjour Aura Stream,\n\nNom : ${name}\nE-mail : ${email}\n\nMa demande :\n${message}`;
      window.open(`https://wa.me/213557828812?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
      showToast("WhatsApp est ouvert avec ton message prêt à envoyer.");
    });

    ["customer-first-name", "customer-last-name", "customer-whatsapp"].forEach(id => {
      document.getElementById(id).addEventListener("change", () => saveCheckoutProfile());
    });

    async function verifyPaymentReturn() {
      const orderId = initialPaymentOrder;
      if (!orderId || !currentUser) return;
      activeOrderId = orderId;
      highlightedOrderId = orderId;
      sessionStorage.setItem("aura_order_id", orderId);
      try {
        const payment = await apiRequest("/verify-payment", { method: "POST", body: JSON.stringify({ order_id: orderId }) });
        if (payment?.payment_status !== "paid") throw new Error("Payment pending");
        sessionStorage.removeItem("aura_partner_checkout_attempt");
        void partnerUI.refresh({force:true}).catch(()=>undefined);
        cart = [];
        funnel.reset();
        setRenewalOrderId(null);
        activePromo = null;
        setRenewalOffer(null);
        updateCart();
        showRoute("order");
        showToast("Paiement vérifié — finalise l’activation dans Mes commandes si nécessaire");
      } catch {
        showRoute("order");
        showToast("Paiement en cours de vérification");
      }
    }

    document.addEventListener("aura:languagechange", ({ detail }) => {
      if (routeLanguage !== detail.language) {
        routeLanguage = detail.language;
        const url = new URL(window.location.href);
        if (!contentRoutes[activeRoute]) {
          url.pathname = localizedPath(seoRoutes[activeRoute]?.path || "/", routeLanguage);
          window.history.replaceState(window.history.state, "", url);
          renderedLocation = window.location.href;
        }
      }
      updateRouteMetadata(activeRoute);
      updateCrawlableLinks(activeRoute);
      updateCart();
      renderGuestLoginLabel();
      updateMobileMenuLabel();
      adminInstance?.syncStockProfileRows();
      if (activeRoute === "order" && currentUser) loadMyOrders();
      if (activeRoute === "admin" && currentUser?.is_admin === true) loadAdminDashboard({ refresh: true });
      renderPartnerPrices();
      if (activeRoute === "partner" && !document.getElementById("partner-application-form")) partnerUI.draw();
      if (document.getElementById("admin-partner-tab")?.getAttribute("aria-selected")==="true") void partnerUI.loadAdmin();
    });

    function cartSavings(subtotal) {
      return partnerSavings(subtotal, partnerUI?.state(), activeRenewalOffer?.discount_amount ?? activePromo?.discount_amount ?? 0);
    }
    function partnerWins(subtotal) {
      const reduction = partnerReduction(subtotal,partnerUI?.state());
      return reduction > 0 && reduction >= Number(activeRenewalOffer?.discount_amount ?? activePromo?.discount_amount ?? 0);
    }
    function partnerPriceHtml(amount, showOffer = true, from = false) {
      const state = partnerUI?.state();
      const reduction = showOffer ? partnerReduction(amount,state) : 0;
      const publicPrice = escapeHTML(formatPrice(amount));
      const prefix = from ? escapeHTML(t("À partir de"))+" " : "";
      if (!reduction) return prefix+publicPrice;
      return `<span class="block text-sm font-medium opacity-60"><del>${publicPrice}</del></span>${prefix}${escapeHTML(formatPrice(amount-reduction))}
        <span class="inline-block rounded-full bg-green-50 px-2 py-1 align-middle text-xs font-bold text-green-800">${escapeHTML(t(tierNames[state.partner_tier]))} −${Number(state.discount_percent)} %</span>`;
    }
    function renderPartnerPrices() {
      document.querySelectorAll(".product-card").forEach(card=>{
        const button=card.querySelector('.duration-btn[aria-pressed="true"]');
        const target=card.querySelector(".price-value");
        if(button && target) target.innerHTML=partnerPriceHtml(Number(button.dataset.price));
      });
      document.querySelectorAll("[data-partner-public-price]").forEach(target=>{
        target.innerHTML=partnerPriceHtml(Number(target.dataset.partnerPublicPrice),true,target.hasAttribute("data-partner-from"));
      });
    }
    let applicationSubmit;
    async function restorePartnerApplication(user) {
      let draft;
      try {draft=JSON.parse(sessionStorage.getItem("aura_partner_application")||"null");} catch {}
      if(!draft || !user?.email || draft.email!==user.email.toLowerCase()) return false;
      if(applicationSubmit) return applicationSubmit;
      applicationSubmit=(async()=>{
        try {
          await partnerUI.submit(draft.answers);
          sessionStorage.removeItem("aura_partner_application");
          return true;
        } catch(error) {
          if(error.status===409) {sessionStorage.removeItem("aura_partner_application");return true;}
          showToast(error.message);
          return false;
        }
      })();
      try {return await applicationSubmit;} finally {applicationSubmit=null;}
    }
    partnerUI=createPartnerUI({
      api:apiRequest,t,escape:escapeHTML,price:formatPrice,date:formatDateTime,getUser:()=>currentUser,
      onChange:()=>{renderPartnerPrices();updateCart();},toast:showToast,
      language:getLanguage,
      addToCart:lines=>{
        const catalog = [...allowedCartPrices].map(([key,price])=>{
          const [service,name,duration]=key.split("|");
          return {service,name,duration,price};
        });
        const byName = new Map(catalog.map(item=>[apiProductName(item),item]));
        const quantities = Array.isArray(lines) ? lines.map(line=>Number(line.quantity)) : [];
        if (!quantities.length || quantities.some(quantity=>!Number.isInteger(quantity) || quantity<1)
          || lines.some(line=>!byName.has(line.name))) {
          showToast("Impossible de reconstruire cette commande.");
          return;
        }
        if (quantities.reduce((sum,value)=>sum+value,cart.length)>20) {
          showToast("Le panier est limité à 20 articles.");
          return;
        }
        cart.push(...lines.flatMap((line,index)=>Array.from({length:quantities[index]},()=>({...byName.get(line.name)}))));
        setRenewalOrderId(null);
        clearPromo();
        updateCart();
        showRoute("cart");
      },
      showOrder:id=>{highlightedOrderId=id;showRoute("order");},
    });
    updateCart();
    showLocationRoute();
    void funnel.flush();
    window.addEventListener("storage", event => {
      funnel.syncConsent();
      if (!event.key || event.key === "aura_checkout_measurement") renderGuestLoginLabel();
    });
    void sessionRecovery.check();
    window.addEventListener("online", () => {
      void sessionRecovery.check({ force: true });
      void funnel.flush();
    });
    window.addEventListener("focus", () => { void sessionRecovery.check(); });
    document.addEventListener("visibilitychange", () => {
      renderGuestLoginLabel();
      if (document.visibilityState === "visible") void sessionRecovery.check();
    });
