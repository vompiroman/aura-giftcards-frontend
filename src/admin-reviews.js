// Review moderation. Loaded with the admin chunk only.
import { t } from "./i18n.js";
import { orderItemPresentation } from "./order-display.js";
import { starRating } from "./reviews.js";

const STATUS = {
  pending: { label: "À valider", style: "bg-amber-50 text-amber-800" },
  approved: { label: "Publié", style: "bg-green-50 text-green-800" },
  rejected: { label: "Non publié", style: "bg-black/5 text-black/65" },
};

export function createAdminReviews({ apiRequest, escapeHTML, formatDateTime, getCurrentUser, onChanged, showToast }) {
  const list = document.getElementById("admin-reviews-list");
  const badge = document.getElementById("admin-reviews-pending");
  let loads = 0;

  const action = (review, status, label, style) =>
    `<button type="button" class="min-h-11 rounded-xl px-5 text-sm font-bold transition disabled:opacity-60 ${style}" data-review-id="${escapeHTML(review.id)}" data-review-next="${status}">${t(label)}</button>`;

  function card(review) {
    const status = STATUS[review.status] || STATUS.pending;
    return `<article class="min-w-0 rounded-2xl border border-black/10 p-5" data-review-status="${escapeHTML(review.status)}">
      <div class="flex flex-wrap items-center justify-between gap-3">${starRating(review.rating)}<span class="rounded-full px-3 py-1 text-xs font-bold ${status.style}">${t(status.label)}</span></div>
      <p class="mt-3 text-sm leading-6 [overflow-wrap:anywhere]" dir="auto" data-i18n-ignore>${escapeHTML(review.comment)}</p>
      <p class="mt-3 text-xs text-black/60 [overflow-wrap:anywhere]" data-i18n-ignore><bdi class="font-bold text-graphite">${escapeHTML(review.display_name)}</bdi> · ${escapeHTML(orderItemPresentation(review).label)} · ${escapeHTML(formatDateTime(review.created_at))} · <bdi dir="ltr">${escapeHTML(review.order_id)}</bdi></p>
      <div class="mt-4 flex flex-wrap gap-3">
        ${review.status !== "approved" ? action(review, "approved", "Publier", "bg-aura text-white hover:bg-[#BE2E3D]") : ""}
        ${review.status !== "rejected" ? action(review, "rejected", review.status === "approved" ? "Retirer du site" : "Ne pas publier", "border border-black/15 hover:border-black/35") : ""}
      </div>
    </article>`;
  }

  async function load() {
    if (getCurrentUser()?.is_admin !== true) return;
    const request = ++loads;
    try {
      const result = await apiRequest("/admin/reviews");
      if (request !== loads) return;
      const reviews = Array.isArray(result.reviews) ? result.reviews : [];
      const pending = reviews.filter(review => review.status === "pending");
      badge.textContent = String(pending.length);
      badge.classList.toggle("hidden", !pending.length);
      list.innerHTML = [...pending, ...reviews.filter(review => review.status !== "pending")].map(card).join("")
        || `<p class="py-10 text-center text-sm text-black/60">${t("Aucun avis pour le moment.")}</p>`;
    } catch (error) {
      if (request !== loads) return;
      list.innerHTML = `<p class="rounded-xl bg-red-50 p-4 text-sm text-red-800">${escapeHTML(t(error.message || "Chargement impossible."))}</p>`;
    }
  }

  list.addEventListener("click", async event => {
    const button = event.target.closest("[data-review-next]");
    if (!button) return;
    button.disabled = true;
    const approved = button.dataset.reviewNext === "approved";
    try {
      await apiRequest(`/admin/reviews/${encodeURIComponent(button.dataset.reviewId)}`, {
        method: "PATCH", body: JSON.stringify({ status: button.dataset.reviewNext }),
      });
      await load();
      // The clicked button was replaced with the refreshed list.
      list.focus({ preventScroll: true });
      showToast(approved ? "Avis publié sur le site" : "Avis retiré de la publication");
      onChanged();
    } catch (error) {
      showToast(error.message || "Modification impossible");
      button.disabled = false;
    }
  });

  return { load };
}
