// Customer reviews: the form offered when a customer renews (or from an order)
// and the approved reviews shown on the home page.
import { formatLocalizedDate, t } from "./i18n.js";
import { orderItemPresentation } from "./order-display.js";

const DISMISSED_KEY = "aura_review_dismissed";

export function starRating(rating) {
  const value = Math.min(5, Math.max(1, Math.round(Number(rating) || 1)));
  return `<span class="review-rating" role="img" data-i18n-ignore aria-label="${t("{count} étoiles sur 5", { count: value })}"><span aria-hidden="true">${"★".repeat(value)}</span><span aria-hidden="true" class="review-rating-empty">${"★".repeat(5 - value)}</span></span>`;
}

export function isDeliveredOrder(order) {
  return order?.payment_status === "paid" && ["active", "completed"].includes(order.status);
}

export function createReviews({ apiRequest, escapeHTML, getAuthRevision, showToast }) {
  const dialog = document.getElementById("review-dialog");
  const form = document.getElementById("review-form");
  const feedback = document.getElementById("review-feedback");
  const submit = form.querySelector("[type=submit]");
  const skip = document.getElementById("review-skip");
  let eligibleRevision = null;
  let current = null;

  const canReview = () => eligibleRevision !== null && eligibleRevision === getAuthRevision();
  const syncButton = () => document.querySelector(".leave-review")?.classList.toggle("hidden", !canReview());

  function dismissed(orderId) {
    try { return localStorage.getItem(DISMISSED_KEY) === orderId; } catch { return false; }
  }

  // Optional: when it fails, renewals work exactly as before.
  async function refresh() {
    const revision = getAuthRevision();
    eligibleRevision = null;
    const result = await apiRequest("/reviews/eligibility").catch(() => null);
    if (revision !== getAuthRevision()) return;
    if (result?.can_review === true) eligibleRevision = revision;
    syncButton();
  }

  function open(orderId, onDone) {
    current = { orderId, onDone, revision: getAuthRevision(), sent: false };
    form.reset();
    feedback.textContent = "";
    submit.disabled = false;
    submit.textContent = t(onDone ? "Envoyer et renouveler" : "Envoyer mon avis");
    skip.textContent = t(onDone ? "Renouveler sans laisser d’avis" : "Annuler");
    dialog.showModal();
  }

  // The customer already chose to renew: whatever they do with the review,
  // closing the form always continues to the cart.
  dialog.addEventListener("close", () => {
    const closed = current;
    current = null;
    if (!closed || closed.revision !== getAuthRevision()) return;
    if (closed.onDone && !closed.sent) {
      try { localStorage.setItem(DISMISSED_KEY, closed.orderId); } catch { /* Asked again next time. */ }
    }
    closed.onDone?.();
    if (closed.sent) showToast("Merci ! Ton avis sera publié après vérification.");
  });
  dialog.addEventListener("click", event => {
    if (event.target.closest("[data-review-close], #review-skip")) dialog.close();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const attempt = current;
    if (!attempt || submit.disabled) return;
    const rating = Number(new FormData(form).get("rating"));
    const comment = form.elements.comment.value.trim();
    if (!rating || comment.length < 3) {
      feedback.textContent = t(rating ? "Écris un commentaire d’au moins 3 caractères." : "Choisis une note de 1 à 5 étoiles.");
      (rating ? form.elements.comment : form.querySelector("[name=rating]")).focus();
      return;
    }
    submit.disabled = true;
    feedback.textContent = "";
    try {
      await apiRequest("/reviews", { method: "POST", body: JSON.stringify({ order_id: attempt.orderId, rating, comment }) });
      eligibleRevision = null;
      syncButton();
      if (current !== attempt) return;
      attempt.sent = true;
      dialog.close();
    } catch (error) {
      if (current === attempt) feedback.textContent = t(error.message || "Impossible d’enregistrer ton avis pour le moment.");
    } finally {
      if (current === attempt) submit.disabled = false;
    }
  });

  let published = [];
  const section = document.getElementById("home-reviews");
  function renderHome() {
    section.classList.toggle("hidden", !published.length);
    document.getElementById("home-reviews-list").innerHTML = published.map(review => {
      const service = orderItemPresentation(review);
      return `<article class="flex min-w-0 flex-col rounded-2xl border border-black/10 bg-white p-6 shadow-soft" data-i18n-ignore>
        ${starRating(review.rating)}
        <blockquote class="mt-4 flex-1 text-sm leading-6 text-black/70 [overflow-wrap:anywhere]" dir="auto">${escapeHTML(review.comment)}</blockquote>
        <div class="mt-5 flex items-center gap-3 border-t border-black/10 pt-4">
          <span class="grid h-11 w-11 shrink-0 place-items-center rounded-xl ${service.background}"><img src="${service.icon}" alt="" class="h-6 w-8 object-contain" loading="lazy"></span>
          <div class="min-w-0"><p class="font-title text-sm font-bold [overflow-wrap:anywhere]"><bdi>${escapeHTML(review.display_name)}</bdi></p>
          <p class="mt-1 text-xs text-black/60">${escapeHTML(service.label)} · ${escapeHTML(formatLocalizedDate(review.created_at, { month: "long", year: "numeric" }))}</p></div>
        </div>
        <p class="mt-3 text-xs font-bold text-green-700">${t("Achat vérifié")}</p>
      </article>`;
    }).join("");
  }
  // Below the fold: requested only when a visitor gets close to it.
  const observer = new IntersectionObserver(async entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    const result = await apiRequest("/reviews").catch(() => null);
    published = Array.isArray(result?.reviews) ? result.reviews : [];
    renderHome();
  }, { rootMargin: "400px 0px" });
  observer.observe(document.getElementById("trust-title"));
  document.addEventListener("aura:languagechange", () => { if (published.length) renderHome(); });

  return {
    refresh,
    open,
    // Runs the renewal, after offering a review when one is still possible.
    beforeRenewal(order, renew) {
      const orderId = String(order?.order_id || "");
      if (!orderId || !isDeliveredOrder(order) || !canReview() || dismissed(orderId)) return renew();
      open(orderId, renew);
    },
  };
}
