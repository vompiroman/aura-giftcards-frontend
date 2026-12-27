// Administration: loaded with import() only when the admin view needs it,
// after the account is known to be an administrator (A10). Visitors and
// customers never download it. Access checks stay on the server.
import { formatLocalizedDate, formatLocalizedNumber, getLanguage, getLocale, t } from "./i18n.js";
import { landingRoutes } from "./catalog.js";
import { orderItemPresentation } from "./order-display.js";
import { groupInventoryByAccount, groupedInventoryPayload } from "./inventory-groups.js";
import { customerPicker, customerLabel } from "./admin-customer-picker.js";
import { orderPhone, showPhoneOrderForm } from "./admin-phone-order.js";
import { createAdminSecurity } from "./admin-security.js";
import { createAdminReviews } from "./admin-reviews.js";

export function createAdmin({
  API_BASE, apiRequest, escapeHTML, formatDateTime, formatPrice, getAuthRevision, getCurrentUser,
  getPartnerUI, localizedSubscriptionName, refreshAuthSession, scrollMotion, showToast,
}) {
    let adminOrdersPage = 1;
    let adminOrdersTotalPages = 1;
    let adminOrdersLoad = 0;
    let adminLoaded = false;
    let adminRevenueReport = null;
    let adminInventory = [];
    // Only the latest inventory request may render: a slower answer to an older
    // filter click must not replace the view asked for last.
    let adminInventoryRequest = 0;
    let adminStockFilter = "all";
    const expandedStockAccounts = new Set();
    const adminReviews = createAdminReviews({
      apiRequest, escapeHTML, formatDateTime, getCurrentUser, showToast, onChanged: () => void loadAdminAudit(),
    });
    const adminSecurity = createAdminSecurity({ api: apiRequest, t, onVerified: () => void loadAdminDashboard() });

    function setAdminFeedback(message = "", isError = true) {
      const box = document.getElementById("admin-global-feedback");
      if (!box) return;
      box.textContent = t(message);
      box.classList.toggle("hidden", !message);
      box.classList.toggle("border-red-200", Boolean(message) && isError);
      box.classList.toggle("bg-red-50", Boolean(message) && isError);
      box.classList.toggle("text-red-800", Boolean(message) && isError);
      box.classList.toggle("border-green-200", Boolean(message) && !isError);
      box.classList.toggle("bg-green-50", Boolean(message) && !isError);
      box.classList.toggle("text-green-800", Boolean(message) && !isError);
    }

    function adminPaymentStatusLabel(status) {
      return t(({
        paid: "Payé",
        unpaid: "Non payé",
        failed: "Échoué"
      })[status] || "Statut de paiement inconnu");
    }

    function formatRevenueChartDate(value) {
      const date = new Date(`${value}T12:00:00`);
      if (Number.isNaN(date.getTime())) return String(value || "—");
      return new Intl.DateTimeFormat(getLocale(), {
        day: "2-digit",
        month: "short"
      }).format(date).replace(".", "");
    }

    function algiersDateInputValue(date = new Date()) {
      return new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Algiers" }).format(date);
    }

    function initializeAdminRevenueRange() {
      const startInput = document.getElementById("admin-revenue-start");
      const endInput = document.getElementById("admin-revenue-end");
      if (!startInput || !endInput) return;
      const today = new Date();
      const firstDay = new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000);
      const maximum = algiersDateInputValue(today);
      startInput.max = maximum;
      endInput.max = maximum;
      if (!startInput.value) startInput.value = algiersDateInputValue(firstDay);
      if (!endInput.value) endInput.value = maximum;
    }

    function selectedAdminRevenueRange() {
      initializeAdminRevenueRange();
      const startDate = document.getElementById("admin-revenue-start")?.value || "";
      const endDate = document.getElementById("admin-revenue-end")?.value || "";
      const startTime = Date.parse(`${startDate}T00:00:00Z`);
      const endTime = Date.parse(`${endDate}T00:00:00Z`);
      const days = Math.floor((endTime - startTime) / (24 * 60 * 60 * 1000)) + 1;
      if (!startDate || !endDate || !Number.isFinite(days)) {
        throw new Error("Sélectionnez une date de début et une date de fin.");
      }
      if (days < 1) throw new Error("La date de fin doit être postérieure à la date de début.");
      if (days > 366) throw new Error("La période ne peut pas dépasser 366 jours.");
      return { startDate, endDate, days };
    }

    function formatRevenuePeriod(startDate, endDate) {
      const formatter = new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "short", year: "numeric" });
      const start = formatter.format(new Date(`${startDate}T12:00:00`));
      const end = formatter.format(new Date(`${endDate}T12:00:00`));
      if (getLanguage() === "ar") return `من ${start} إلى ${end}`;
      if (getLanguage() === "en") return `From ${start} to ${end}`;
      return `Du ${start} au ${end}`;
    }

    function setAdminRevenueFeedback(message = "", isError = false) {
      const feedback = document.getElementById("admin-revenue-feedback");
      if (!feedback) return;
      feedback.textContent = t(message);
      feedback.classList.toggle("hidden", !message);
      feedback.classList.toggle("text-red-700", Boolean(message) && isError);
      feedback.classList.toggle("text-green-700", Boolean(message) && !isError);
    }

    function csvCell(value) {
      return `"${String(value ?? "").replaceAll('"', '""')}"`;
    }

    function parseCsvRow(row) {
      const cells = [];
      let value = "";
      let quoted = false;
      for (let index = 0; index < row.length; index += 1) {
        const character = row[index];
        if (character === '"' && quoted && row[index + 1] === '"') {
          value += '"';
          index += 1;
        } else if (character === '"') {
          quoted = !quoted;
        } else if (character === ";" && !quoted) {
          cells.push(value);
          value = "";
        } else {
          value += character;
        }
      }
      cells.push(value);
      return cells;
    }

    function localizeCsv(csv) {
      if (getLanguage() === "fr") return csv;
      const withoutBom = String(csv || "").replace(/^\uFEFF/, "");
      const rows = withoutBom.split(/\r?\n/).map(row => (
        parseCsvRow(row).map(cell => csvCell(t(cell))).join(";")
      ));
      return `\uFEFF${rows.join("\r\n")}`;
    }

    function downloadAdminRevenueExport() {
      if (!adminRevenueReport) return;
      const daily = Array.isArray(adminRevenueReport.daily) ? adminRevenueReport.daily : [];
      const totalRevenue = daily.reduce((sum, row) => sum + Number(row.revenue || 0), 0);
      const totalSales = daily.reduce((sum, row) => sum + Number(row.sales || 0), 0);
      const rows = [
        [t("Rapport Aura Stream — Revenus encaissés")],
        [t("Date de début"), adminRevenueReport.startDate],
        [t("Date de fin"), adminRevenueReport.endDate],
        [t("Généré le"), new Date().toLocaleString(getLocale())],
        [],
        [t("Date"), t("Ventes payées"), t("Revenus encaissés (DA)")],
        ...daily.map(row => [row.date, Number(row.sales || 0), Number(row.revenue || 0)]),
        [],
        ["TOTAL", totalSales, totalRevenue]
      ];
      const csv = `\uFEFF${rows.map(row => row.map(csvCell).join(";")).join("\r\n")}`;
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `revenus-aura-${adminRevenueReport.startDate}-${adminRevenueReport.endDate}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast("Le fichier Excel est prêt");
    }

    function adminOrderStatusLabel(status) {
      return ({
        pending: "En attente",
        active: "Activé",
        completed: "Terminé",
        cancelled: "Annulé"
      })[status] || status || "Inconnu";
    }

    function adminOrderFollowUp(order) {
      if (order.payment_status !== "paid") {
        return { label: "Paiement non confirmé", className: "bg-amber-50 text-amber-700", disconnect: false };
      }
      if (order.status === "completed") {
        return { label: "Déconnecté / clôturé", className: "bg-black/5 text-black/55", disconnect: false };
      }
      if (order.status === "cancelled") {
        return { label: "Annulé", className: "bg-red-50 text-red-700", disconnect: false };
      }
      if (order.status === "pending" && order.subscription_starts_on && Date.parse(order.expires_at) <= Date.now()) {
        return { label: t("Expiré"), className: "bg-red-50 text-red-700", disconnect: false };
      }
      if (order.status === "pending") {
        return { label: "Activation en attente", className: "bg-amber-50 text-amber-700", disconnect: false };
      }
      const expiresAt = new Date(order.expires_at || "");
      if (!Number.isFinite(expiresAt.getTime())) {
        return { label: "Date à vérifier", className: "bg-amber-50 text-amber-700", disconnect: false };
      }
      const remaining = expiresAt.getTime() - Date.now();
      if (remaining <= 0) {
        const hasNetflix = Array.isArray(order.items)
          && order.items.some(item => orderItemPresentation(item).key === "netflix");
        return { label: hasNetflix ? "À déconnecter" : "Expiré", className: "bg-red-50 text-red-700", disconnect: hasNetflix };
      }
      if (remaining <= 3 * 24 * 60 * 60 * 1000) {
        return { label: "Expire sous 3 jours", className: "bg-amber-50 text-amber-700", disconnect: false };
      }
      return { label: "Actif", className: "bg-green-50 text-green-700", disconnect: false };
    }

    function adminOrdersPageLabel(total) {
      if (getLanguage() === "ar") {
        const count = total === 1 ? "طلب واحد" : total === 2 ? "طلبان" : total >= 11 ? `${total} طلباً` : `${total} طلبات`;
        return `الصفحة ${adminOrdersPage} من ${adminOrdersTotalPages} · ${count}`;
      }
      if (getLanguage() === "en") {
        return `Page ${adminOrdersPage} of ${adminOrdersTotalPages} · ${total} order${total === 1 ? "" : "s"}`;
      }
      return `Page ${adminOrdersPage} sur ${adminOrdersTotalPages} · ${total} commande${total === 1 ? "" : "s"}`;
    }

    function activateAdminTab(name) {
      document.querySelectorAll(".admin-tab").forEach(button => {
        const active = button.dataset.adminTab === name;
        button.setAttribute("aria-selected", String(active));
        button.tabIndex = active ? 0 : -1;
        button.classList.toggle("bg-graphite", active);
        button.classList.toggle("text-white", active);
        button.classList.toggle("text-black/55", !active);
      });
      document.querySelectorAll("[data-admin-panel]").forEach(panel => {
        panel.classList.toggle("hidden", panel.dataset.adminPanel !== name);
      });
      if (name === "orders") loadAdminOrders();
      if (name === "stock") loadAdminInventory();
      if (name === "promos") loadAdminPromos();
      if (name === "reviews") void adminReviews.load();
      if (name === "activity") loadAdminAudit();
      if (name === "partners") void getPartnerUI()?.loadAdmin();
    }

    const adminFunnelStages = {
      product_view: "Fiche → ajout au panier",
      add_to_cart: "Ajout → ouverture du panier",
      cart_view: "Panier → connexion ou coordonnées",
      login_view: "Connexion requise → coordonnées",
      customer_info: "Coordonnées → récapitulatif",
      summary_view: "Récapitulatif → paiement préparé",
      payment_prepared: "Paiement préparé → paiement confirmé",
    };
    let adminFunnelLoad = 0;

    async function loadAdminCheckoutFunnel() {
      const request = ++adminFunnelLoad;
      const revision = getAuthRevision();
      const status = document.getElementById("admin-funnel-status");
      const results = document.getElementById("admin-funnel-results");
      results.replaceChildren();
      status.textContent = t("Chargement du parcours d’achat…");
      try {
        const report = await apiRequest("/admin/checkout-funnel");
        if (request !== adminFunnelLoad || revision !== getAuthRevision()) return;
        const counts = (report.stages || []).filter(row => row.reached > 0);
        const date = value => formatLocalizedDate(value + "T12:00:00Z", { day: "numeric", month: "short", year: "numeric" });
        status.textContent = `${date(report.from)} — ${date(report.through)} · ${t("Paiements suivis / confirmés")} ${formatLocalizedNumber(report.tracked_paid_orders)} / ${formatLocalizedNumber(report.all_paid_orders)}`;
        if (!counts.length) {
          results.textContent = t("Aucun parcours mesuré sur cette période.");
          return;
        }
        const cards = document.createElement("div");
        cards.className = "grid min-w-0 gap-4 sm:grid-cols-2";
        for (const landing of Object.values(landingRoutes)) {
          const serviceRows = counts.filter(row => row.service === landing.service.toLowerCase());
          if (!serviceRows.length) continue;
          const card = document.createElement("section");
          card.className = "min-w-0 rounded-xl border border-black/10 bg-ivory p-4";
          const heading = document.createElement("h3");
          heading.className = "font-title font-bold";
          heading.textContent = landing.product;
          const rows = document.createElement("dl");
          rows.className = "mt-2 space-y-2 text-sm";
          for (const [stage, label] of Object.entries(adminFunnelStages)) {
            const row = serviceRows.find(item => item.stage === stage);
            if (!row) continue;
            const line = document.createElement("div");
            line.className = "flex flex-wrap justify-between gap-x-3 gap-y-1";
            const title = document.createElement("dt");
            title.textContent = t(label);
            const value = document.createElement("dd");
            value.className = "font-bold tabular-nums";
            value.dir = "ltr";
            value.textContent = `${formatLocalizedNumber(row.continued)} / ${formatLocalizedNumber(row.reached)}`;
            line.append(title, value);
            rows.append(line);
          }
          card.append(heading, rows);
          cards.append(card);
        }
        results.append(cards);
      } catch {
        if (request === adminFunnelLoad && revision === getAuthRevision()) {
          status.textContent = t("Mesure du parcours momentanément indisponible.");
        }
      }
    }

    async function loadAdminOverview() {
      const range = selectedAdminRevenueRange();
      const exportButton = document.getElementById("admin-revenue-export");
      const chart = document.getElementById("admin-revenue-chart");
      adminRevenueReport = null;
      if (exportButton) exportButton.disabled = true;
      setAdminRevenueFeedback("");
      if (chart) {
        chart.innerHTML = '<p class="grid min-h-56 place-items-center text-sm font-semibold text-black/60"><i class="fa-solid fa-spinner fa-spin mr-2 text-aura" aria-hidden="true"></i>Calcul des revenus…</p>';
      }
      const params = new URLSearchParams({
        start_date: range.startDate,
        end_date: range.endDate
      });
      const result = await apiRequest(`/admin/dashboard?${params}`);
      void loadAdminCheckoutFunnel();
      const summary = result.summary || {};
      document.getElementById("admin-revenue-total").textContent = formatPrice(Number(summary.revenue_total || 0));
      document.getElementById("admin-revenue-period").textContent = formatPrice(Number(summary.revenue_period || 0));
      document.getElementById("admin-paid-orders").textContent = String(Number(summary.paid_orders_total || 0));
      document.getElementById("admin-pending-orders").textContent = String(Number(summary.activation_pending || 0));
      document.getElementById("admin-average-order").textContent = `Panier moyen : ${formatPrice(Number(summary.average_order || 0))}`;
      document.getElementById("admin-payment-alerts").textContent =
        `Non payées : ${Number(summary.unpaid_orders || 0)} · Échouées : ${Number(summary.failed_payments || 0)}`;
      document.getElementById("admin-generated-at").textContent = `Mis à jour ${formatDateTime(result.generated_at)}`;
      document.getElementById("admin-period-label").textContent = formatRevenuePeriod(
        result.period_start || range.startDate,
        result.period_end || range.endDate
      );

      const daily = Array.isArray(result.revenue_by_day) ? result.revenue_by_day : [];
      const maxRevenue = Math.max(1, ...daily.map(row => Number(row.revenue || 0)));
      const chartDays = daily.map(row => {
        const revenue = Number(row.revenue || 0);
        const sales = Number(row.sales || 0);
        const height = revenue > 0 ? Math.max(8, Math.round((revenue / maxRevenue) * 100)) : 3;
        const dateLabel = formatRevenueChartDate(row.date);
        const priceLabel = formatPrice(revenue);
        const salesLabel = getLanguage() === "ar"
          ? sales === 1
            ? "عملية بيع واحدة"
            : sales === 2
              ? "عمليتا بيع"
              : `${sales} مبيعات`
          : getLanguage() === "en"
            ? `${sales} sale${sales === 1 ? "" : "s"}`
            : `${sales} vente${sales === 1 ? "" : "s"}`;
        return `<article class="revenue-chart-day" role="listitem" aria-label="${escapeHTML(`${dateLabel} : ${priceLabel}, ${salesLabel}`)}" title="${escapeHTML(`${dateLabel} · ${priceLabel} · ${salesLabel}`)}">
          <span class="revenue-chart-value">${escapeHTML(priceLabel)}</span>
          <span class="revenue-chart-track" aria-hidden="true"><span class="revenue-chart-bar" style="height:${height}%"></span></span>
          <span class="revenue-chart-date">${escapeHTML(dateLabel)}<small class="revenue-chart-sales">${escapeHTML(salesLabel)}</small></span>
        </article>`;
      }).join("");
      chart.innerHTML = chartDays
        ? `<div class="revenue-chart-inner" role="list" style="--revenue-days:${daily.length}">${chartDays}</div>`
        : '<p class="grid min-h-56 place-items-center text-sm text-black/60">Aucune vente sur cette période.</p>';
      adminRevenueReport = {
        startDate: result.period_start || range.startDate,
        endDate: result.period_end || range.endDate,
        daily
      };
      if (exportButton) exportButton.disabled = false;

      const stock = (Array.isArray(result.stock) ? result.stock : []).filter(
        item => String(item?.service || "").trim().toLowerCase() === "netflix",
      );
      document.getElementById("admin-stock-summary").innerHTML = stock.map(item => {
        const available = Number(item.available || 0);
        const warning = available <= 2;
        return `<article class="flex items-center justify-between rounded-xl border border-black/10 p-4">
          <div><p class="font-title text-sm font-bold capitalize">${escapeHTML(item.service)}</p><p class="mt-1 text-xs text-black/60">${Number(item.assigned || 0)} attribué(s)</p></div>
          <span class="rounded-full px-3 py-1.5 text-xs font-extrabold ${warning ? "bg-red-50 text-red-700" : "bg-green-50 text-green-700"}">${available} disponible(s)</span>
        </article>`;
      }).join("");
    }

    function openBaridiMobDialog(order, opener) {
      const revision = getAuthRevision();
      const dialog = document.createElement("dialog");
      dialog.className = "admin-stock-dialog m-auto w-[min(94vw,470px)] rounded-3xl border border-black/10 bg-white p-0 text-graphite shadow-2xl";
      dialog.setAttribute("aria-labelledby", "baridimob-title");
      const today = algiersDateInputValue();
      dialog.innerHTML = `
        <form class="grid gap-4 p-5 sm:p-7" autocomplete="off">
          <h2 id="baridimob-title" class="font-title text-xl font-bold">${t("Virement BaridiMob")}</h2>
          <div class="rounded-xl bg-black/5 p-3">
            <p class="break-all text-xs" dir="ltr">${escapeHTML(order.order_id)}</p>
            <p class="mt-1 break-all text-sm"><bdi dir="ltr">${escapeHTML(order.assigned_email || order.customer_whatsapp || "")}</bdi></p>
            <p class="mt-2 font-title text-xl font-bold">${escapeHTML(formatPrice(Number(order.amount)))}</p>
          </div>
          <label class="grid gap-1 text-sm font-bold">${t("Référence du virement")}
            <input name="reference" dir="ltr" required maxlength="80" spellcheck="false" autofocus class="min-h-11 min-w-0 rounded-xl border border-black/20 px-3 font-normal">
          </label>
          <label class="grid gap-1 text-sm font-bold">${t("Montant reçu (DA)")}
            <input name="amount" dir="ltr" required inputmode="decimal" maxlength="14" class="min-h-11 min-w-0 rounded-xl border border-black/20 px-3 font-normal">
          </label>
          <label class="grid min-w-0 gap-1 text-sm font-bold">${t("Date de réception du virement")}
            <input type="date" name="received_on" dir="ltr" required value="${today}" max="${today}" aria-describedby="transfer-date-help" class="min-h-11 w-full min-w-0 rounded-xl border border-black/20 bg-white px-3 font-normal">
            <span id="transfer-date-help" class="text-xs font-normal leading-5 text-black/65">${t("L’abonnement et les revenus démarrent à cette date (heure d’Alger). Un renouvellement anticipé conserve les jours restants.")}</span>
          </label>
          <label class="flex items-start gap-2 text-sm leading-5">
            <input name="verified" type="checkbox" required class="mt-1 h-4 w-4 shrink-0">
            <span>${t("J’ai vérifié le crédit sur mon compte BaridiMob et le client ne paiera pas par carte.")}</span>
          </label>
          <p class="text-xs leading-5 text-black/70">${t("La confirmation lance la livraison habituelle. Un lien SlickPay existant peut rester utilisable.")}</p>
          <p role="alert" class="hidden text-sm font-bold text-red-700"></p>
          <div class="flex flex-wrap justify-end gap-2">
            <button type="button" class="min-h-11 rounded-xl border border-black/15 px-4 text-sm font-bold">${t("Annuler")}</button>
            <button type="submit" class="min-h-11 rounded-xl bg-graphite px-4 text-sm font-bold text-white disabled:opacity-50">${t("Confirmer le virement")}</button>
          </div>
        </form>`;
      const form = dialog.querySelector("form");
      const feedback = form.querySelector('[role="alert"]');
      const submit = form.querySelector('[type="submit"]');
      const cancel = form.querySelector('[type="button"]');
      const warn = message => {
        feedback.textContent = t(message);
        feedback.classList.remove("hidden");
      };
      cancel.onclick = () => dialog.close();
      dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
      dialog.onclose = () => dialog.remove();
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        if (revision !== getAuthRevision() || getCurrentUser()?.is_admin !== true) return dialog.close();
        const reference = form.elements.reference.value.trim();
        const rawAmount = form.elements.amount.value.trim().replace(",", ".");
        const amount = Number(rawAmount);
        const length = reference.replace(/[ /_-]/g, "").length;
        if (!/^[a-zA-Z0-9 /_-]+$/.test(reference) || length < 4 || length > 64) {
          warn("Référence de virement invalide.");
          return form.elements.reference.focus();
        }
        if (!/^\d+(?:\.\d{1,2})?$/.test(rawAmount) || amount !== Number(order.amount)) {
          warn("Le montant reçu doit correspondre au total de la commande.");
          return form.elements.amount.focus();
        }
        const received_on = form.elements.received_on.value;
        const verified = form.elements.verified.checked;
        if (!verified) return;
        for (const control of form.elements) control.disabled = true;
        try {
          const result = await apiRequest("/admin/confirm-baridimob", {
            method: "POST", body: JSON.stringify({ order_id: order.order_id, amount, reference, received_on, verified })
          });
          if (result?.payment_status !== "paid") throw new Error();
          dialog.close();
          if (revision !== getAuthRevision()) return;
          showToast(result.subscription_expired ? t("Virement enregistré. Abonnement déjà expiré, aucun accès attribué.")
            : result.fulfillment_review || result.promo_unavailable ? "Virement enregistré. Livraison à vérifier."
            : result.waiting_for_stock ? "Virement enregistré. En attente de stock."
            : result.awaiting_manual_activation ? "Virement enregistré. Activation manuelle à faire."
            : "Payée par virement BaridiMob");
          await Promise.all([loadAdminOrders(), loadAdminOverview(), loadAdminAudit(), loadAdminInventory()]);
        } catch (error) {
          if (!dialog.open) return;
          if (error.status === 400 || error.status === 409) {
            for (const control of form.elements) control.disabled = false;
            warn(error.message);
          } else {
            dialog.close();
            showToast("Confirmation indisponible. Vérifie le statut avant de réessayer.");
            await loadAdminOrders();
          }
        }
      };
      document.body.append(dialog);
      opener.focus({ preventScroll: true });
      dialog.showModal();
    }

    const orderSearch = document.getElementById("admin-order-search");
    const selectedSummary = document.getElementById("admin-selected-customer");
    let searchTimer, selectedCustomer = null;
    function selectCustomer(customer) {
      selectedCustomer = customer;
      selectedSummary.textContent = customer ? customerLabel(customer) : "";
      document.getElementById("admin-phone-help").hidden = Boolean(customer);
    }
    const closeSuggestions = customerPicker(orderSearch, {
      apiRequest, isCurrent: () => getCurrentUser()?.is_admin === true,
      choose(customer) {
        const byPhone = /^[+0-9 .()/-]+$/.test(orderSearch.value);
        orderSearch.value = byPhone && customer.phone ? customer.phone : customer.email;
        selectCustomer(customer);
        adminOrdersPage = 1;
        void loadAdminOrders();
      }
    });
    orderSearch?.addEventListener("input", () => {
      selectCustomer(null);
      clearTimeout(searchTimer);
      ++adminOrdersLoad;
      const list = document.getElementById("admin-orders-list");
      // Retirer les actions du client précédent dès que le numéro change.
      list.replaceChildren();
      document.getElementById("admin-orders-page").textContent = "";
      document.getElementById("admin-orders-prev").disabled = true;
      document.getElementById("admin-orders-next").disabled = true;
      if (orderPhone(orderSearch.value) || !orderSearch.value.trim()) {
        adminOrdersPage = 1;
        searchTimer = setTimeout(loadAdminOrders, 250);
      }
    });

    function showGuestMatches(list, matches, isCurrent) {
      if (matches === null) {
        const warning = document.createElement("p");
        warning.textContent = t("Recherche des commandes à rattacher indisponible.");
        list.prepend(warning);
        return;
      }
      if (!Array.isArray(matches) || !matches.length) return;
      const panel = document.createElement("section");
      panel.className = "min-w-0 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm";
      panel.innerHTML = `
        <h3 class="font-title font-bold">${t("Commandes à rattacher")}</h3>
        <p class="mt-1 text-xs leading-5">${t("Vérifie le destinataire avant de donner accès aux commandes et aux profils associés. Le numéro seul ne prouve pas l’identité du client.")}</p>`;
      for (const match of matches) {
        const row = document.createElement("div");
        row.className = "mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 pt-3";
        row.innerHTML = `<div class="min-w-0">
          <bdi dir="ltr" class="block font-bold">${escapeHTML(match.phone)}</bdi>
          ${match.ambiguous ? t("Plusieurs comptes utilisent ce numéro. Rattachement bloqué.") : `
            <bdi dir="ltr" class="block break-all">${escapeHTML(match.email)}</bdi>
            <details class="mt-1 text-xs"><summary class="cursor-pointer underline">${t("Voir les références")}</summary>
              ${match.order_ids.map(id => `<bdi dir="ltr" class="block break-all">${escapeHTML(id)}</bdi>`).join("")}
            </details>`}
        </div>`;
        panel.append(row);
        if (match.ambiguous) continue;
        const link = document.createElement("button");
        link.type = "button";
        link.className = "admin-link-guest min-h-11 rounded-xl bg-graphite px-4 text-sm font-bold text-white disabled:opacity-50";
        link.textContent = match.order_ids.length === 1 ? t("Rattacher la commande")
          : t("Rattacher les {count} commandes", { count: formatLocalizedNumber(match.order_ids.length) });
        link.setAttribute("aria-label", link.textContent + " · " + match.email + " · " + match.phone);
        row.append(link);
        link.onclick = async () => {
          if (link.disabled || !isCurrent()) return;
          panel.querySelectorAll("button").forEach(button => { button.disabled = true; });
          try {
            const result = await apiRequest("/admin/link-guest-orders", {
              method: "POST", body: JSON.stringify({ match, confirmed: true })
            });
            if (result?.linked !== match.order_ids.length) throw new Error();
            if (!isCurrent()) return;
            showToast(t("Rattachement effectué."));
            void loadAdminAudit();
          } catch (error) {
            if (!isCurrent()) return;
            showToast(error.status === 409 ? t("La correspondance a changé. Vérifie à nouveau le destinataire.")
              : t("Rattachement non confirmé. Vérifie la liste avant de réessayer."));
          }
          void loadAdminOrders();
        };
      }
      list.prepend(panel);
    }

    async function loadAdminOrders() {
      clearTimeout(searchTimer);
      const list = document.getElementById("admin-orders-list");
      if (!list || getCurrentUser()?.is_admin !== true) return;
      const load = ++adminOrdersLoad;
      const revision = getAuthRevision();
      list.innerHTML = '<p class="py-8 text-center text-sm text-black/60"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Chargement…</p>';
      const search = orderSearch?.value.trim() || "";
      const customer = selectedCustomer;
      const phone = customer ? customer.phone : orderPhone(search);
      const params = new URLSearchParams({
        page: String(adminOrdersPage), matches: "1",
        limit: "25",
        search: customer || phone ? "" : search,
        service: document.getElementById("admin-order-service")?.value || "",
        status: document.getElementById("admin-order-status")?.value || ""
      });
      try {
        const result = customer
          ? await apiRequest(`/admin/orders-by-customer?${params}`, {
              method: "POST", body: JSON.stringify({ customer_user_id: customer.id })
            })
          : phone
          ? await apiRequest(`/admin/orders-by-phone?${params}`, { method: "POST", body: JSON.stringify({ phone }) })
          : await apiRequest(`/admin/all-orders?${params}`);
        if (load !== adminOrdersLoad || revision !== getAuthRevision()) return;
        const orders = Array.isArray(result.orders) ? result.orders : [];
        adminOrdersTotalPages = Math.max(1, Number(result.total_pages || 1));
        document.getElementById("admin-orders-page").textContent = adminOrdersPageLabel(Number(result.total || 0));
        document.getElementById("admin-orders-prev").disabled = adminOrdersPage <= 1;
        document.getElementById("admin-orders-next").disabled = adminOrdersPage >= adminOrdersTotalPages;
        list.innerHTML = orders.map(order => {
          const rawItems = Array.isArray(order.items) ? order.items : [];
          const items = rawItems
            .map(item => escapeHTML(localizedSubscriptionName(item.name || item.service || t("Abonnement"))))
            .join(" · ");
          const activationCredentials = rawItems
            .filter(item => (item?.client_credentials && typeof item.client_credentials === "object") || item?.snapchat_username)
            .map(item => {
              if (item.snapchat_username) return `<div class="mt-3 rounded-xl bg-yellow-50 p-4 text-sm text-graphite"><strong>Snapchat+</strong><p>${t("Ton compte Snapchat")} : <bdi>@${escapeHTML(item.snapchat_username)}</bdi></p><p>${t("Ajout de @aura-stream confirmé")}</p></div>`;
              const credentials = item.client_credentials;
              const serviceName = localizedSubscriptionName(item.name || item.service || t("Abonnement"));
              return `<details class="mt-3 rounded-xl border border-aura/15 bg-[#FFF7F3] p-3" open>
                <summary class="cursor-pointer font-title text-xs font-bold text-graphite">Identifiants d’activation · ${escapeHTML(serviceName)}</summary>
                <div class="mt-3 grid gap-2 text-xs text-black/65 sm:grid-cols-2">
                  <p><span class="font-bold text-graphite">E-mail :</span> ${escapeHTML(credentials.email || "—")}</p>
                  <p><span class="font-bold text-graphite">WhatsApp :</span> ${escapeHTML(credentials.whatsapp || order.customer_whatsapp || "—")}</p>
                  <p class="sm:col-span-2"><span class="font-bold text-graphite">Mot de passe temporaire :</span> <code class="rounded bg-white px-2 py-1 font-mono text-graphite">${escapeHTML(credentials.password || "—")}</code></p>
                </div>
              </details>`;
            }).join("");
          const whatsapp = String(order.customer_whatsapp || "").trim();
          const whatsappDigits = whatsapp.replace(/\D/g, "");
          const paymentClass = order.payment_status === "paid"
            ? "bg-green-50 text-green-700"
            : order.payment_status === "failed"
              ? "bg-red-50 text-red-700"
              : "bg-amber-50 text-amber-700";
          const followUp = adminOrderFollowUp(order);
          return `<article class="rounded-2xl border border-black/10 p-4 sm:p-5">
            <div class="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2"><strong class="font-title text-sm">${escapeHTML(order.order_id)}</strong><span class="rounded-full px-2.5 py-1 text-[10px] font-bold ${paymentClass}">${escapeHTML(order.payment_confirmation_source === "baridimob" && order.payment_status === "paid" ? t("Payée par virement BaridiMob") : adminPaymentStatusLabel(order.payment_status || "unpaid"))}</span></div>
                ${order.payment_confirmation_source === "baridimob" && order.baridimob_received_on
                  ? `<p class="mt-1 text-xs font-bold text-green-800">${t(order.subscription_starts_on ? "Virement et début de l’abonnement le {date}" : "Virement reçu le {date}", { date: `<time datetime="${escapeHTML(order.baridimob_received_on)}">${escapeHTML(new Intl.DateTimeFormat(getLocale(), { dateStyle: "long", timeZone: "UTC" }).format(new Date(order.baridimob_received_on + "T00:00:00Z")))}</time>` })}</p>`
                  : ""}
                <p class="mt-2 truncate text-sm text-black/65">${escapeHTML(order.admin_phone_guest ? t("Client sans compte") : order.assigned_email || "Sans e-mail")}</p>
                ${whatsapp ? `<a class="mt-1 inline-flex items-center gap-2 text-sm font-bold text-[#148A45] hover:underline" href="https://wa.me/${escapeHTML(whatsappDigits)}" target="_blank" rel="noopener noreferrer"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>${escapeHTML(whatsapp)}</a>` : '<p class="mt-1 text-xs text-black/60">WhatsApp non renseigné</p>'}
                <p class="mt-1 text-xs text-black/60">${items || "Aucun article"} · ${formatDateTime(order.created_at)}</p>
                <div class="mt-2 flex flex-wrap items-center gap-2"><span class="rounded-full px-2.5 py-1 text-[10px] font-bold ${followUp.className}">${followUp.label}</span>${order.expires_at ? `<span class="text-xs text-black/60">${order.subscription_starts_on
                  ? escapeHTML(t("Expiration le {date}", { date: formatLocalizedDate(order.expires_at, { dateStyle: "long", timeZone: "Africa/Algiers" }) }))
                  : "Expiration : " + formatDateTime(order.expires_at)}</span>` : ""}</div>
                ${activationCredentials}
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <strong class="font-title text-lg">${formatPrice(Number(order.amount || 0))}</strong>
                ${order.can_confirm_baridimob && order.status === "pending" && order.payment_status === "unpaid" ? `<button type="button" class="admin-baridimob min-h-11 rounded-xl border border-black/15 px-3 text-xs font-bold hover:bg-black/5" data-order-id="${escapeHTML(order.order_id)}"><i class="fa-solid fa-receipt me-2" aria-hidden="true"></i>${t("Virement BaridiMob")}</button>` : ""}
                ${followUp.disconnect ? `<button class="admin-mark-disconnected min-h-11 rounded-xl bg-aura px-3 text-xs font-bold text-white transition hover:bg-[#BE2E3D]" type="button" data-order-id="${escapeHTML(order.order_id)}">Marquer déconnecté</button>` : ""}
                <select class="admin-order-status-select min-h-11 rounded-xl border border-black/15 bg-white px-3 text-xs font-bold" aria-label="${escapeHTML(t("Statut de la commande {reference}", { reference: order.order_id }))}" data-order-id="${escapeHTML(order.order_id)}">
                  ${(order.partner_wallet_refunded_at ? ["cancelled"] : ["pending", "active", "completed", "cancelled"]).map(status =>
                    `<option value="${status}" ${order.status === status ? "selected" : ""}>${adminOrderStatusLabel(status)}</option>`
                  ).join("")}
                </select>
              </div>
            </div>
          </article>`;
        }).join("") || '<p class="py-10 text-center text-sm text-black/60">Aucune commande ne correspond aux filtres.</p>';
        if (customer && result.guest_matches?.length && !orders.length) list.replaceChildren();
        showGuestMatches(list, result.guest_matches, () => load === adminOrdersLoad && revision === getAuthRevision());
        const canCreate = customer ? result.creation?.customer_user_id === customer.id : phone && result.creation?.phone === phone;
        if (canCreate) {
          const create = document.createElement("button");
          create.id = "admin-new-phone-order";
          create.type = "button";
          create.className = "mx-auto min-h-11 min-w-0 max-w-full break-words rounded-xl bg-graphite px-4 text-sm font-bold text-white hover:bg-aura";
          create.textContent = t("Créer une commande pour {phone}", { phone: "\u2066" + (phone || customer.email) + "\u2069" });
          create.onclick = () => showPhoneOrderForm({
            creation: customer ? { ...result.creation, ...customer } : result.creation, opener: create, apiRequest, formatPrice, localizedSubscriptionName,
            isCurrent: () => revision === getAuthRevision() && getCurrentUser()?.is_admin === true,
            onCreated(orderId) {
              selectCustomer(null);
              orderSearch.value = orderId;
              document.getElementById("admin-order-service").value = "";
              document.getElementById("admin-order-status").value = "";
              adminOrdersPage = 1;
              showToast("Commande créée. Paiement en attente.");
              void loadAdminOrders();
              void loadAdminAudit();
            }
          });
          list.prepend(create);
        }
        list.querySelectorAll(".admin-baridimob").forEach(button => {
          button.onclick = () => {
            const order = orders.find(item => item.order_id === button.dataset.orderId);
            if (order?.can_confirm_baridimob) openBaridiMobDialog(order, button);
          };
        });
        list.querySelectorAll(".admin-order-status-select").forEach(select => {
          select.addEventListener("change", async () => {
            const target = orders.find(order => order.order_id === select.dataset.orderId);
            const guestActivation = target?.admin_phone_guest && select.value === "active"
              && target.items?.some(item => /^(Spotify|Crunchyroll)\b/i.test(item?.name || ""));
            if (guestActivation && !window.confirm(t("Le service a-t-il bien été activé pour ce client sans compte ?"))) {
              select.value = target.status;
              return;
            }
            if (target?.partner_wallet_paid && select.value === "cancelled" && !window.confirm(t("Annuler cette commande et rembourser le portefeuille ?"))) {
              select.value = target.status;
              return;
            }
            if (target && !target.partner_wallet_paid && select.value === "cancelled"
              && !window.confirm(t("Annuler cette commande ? Le paiement reste enregistré et aucun remboursement SlickPay n’est lancé. Les profils Netflix attribués passeront « À nettoyer » dans le stock."))) {
              select.value = target.status;
              return;
            }
            select.disabled = true;
            try {
              const result = await apiRequest("/admin/update-order-status", {
                method: "POST",
                body: JSON.stringify({ order_id: select.dataset.orderId, status: select.value, ...(guestActivation && { guest_activation_confirmed: true }) })
              });
              const cleanupProfiles = Number(result?.cleanup_profiles || 0);
              showToast(result?.wallet_refunded
                ? "Portefeuille remboursé."
                : cleanupProfiles > 0
                  ? t("Commande annulée. Profils Netflix à nettoyer : {count}.", { count: formatLocalizedNumber(cleanupProfiles) })
                  : "Statut de la commande mis à jour");
              await Promise.all([loadAdminOrders(), loadAdminOverview(), loadAdminAudit(), loadAdminInventory()]);
            } catch (error) {
              showToast(error.message || "Mise à jour impossible");
              await loadAdminOrders();
            }
          });
        });
        list.querySelectorAll(".admin-mark-disconnected").forEach(button => {
          button.addEventListener("click", async () => {
            const confirmed = window.confirm(t("Confirmer que l’accès a bien été retiré avant de clôturer cette commande ?"));
            if (!confirmed) return;
            button.disabled = true;
            try {
              await apiRequest("/admin/update-order-status", {
                method: "POST",
                body: JSON.stringify({ order_id: button.dataset.orderId, status: "completed" })
              });
              showToast("Commande marquée comme déconnectée");
              await Promise.all([loadAdminOrders(), loadAdminOverview(), loadAdminAudit()]);
            } catch (error) {
              button.disabled = false;
              showToast(error.message || "Mise à jour impossible");
            }
          });
        });
      } catch (error) {
        if (load !== adminOrdersLoad || revision !== getAuthRevision()) return;
        list.innerHTML = `<p class="rounded-xl bg-red-50 p-4 text-sm text-red-800">${escapeHTML(error.message || "Chargement impossible.")}</p>`;
      }
    }

    async function downloadAdminOrdersExport() {
      const button = document.getElementById("admin-orders-export");
      if (!button || getCurrentUser()?.is_admin !== true) return;
      const exportStatus = document.getElementById("admin-orders-export-status");
      if (exportStatus) exportStatus.textContent = "";
      const originalLabel = button.innerHTML;
      button.disabled = true;
      button.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2" aria-hidden="true"></i>Préparation…';
      try {
        const requestExport = () => fetch(`${API_BASE}/admin/orders-export.csv`, {
          method: "GET",
          cache: "no-store",
          credentials: "include",
          headers: { "Accept-Language": getLanguage() },
        });
        let response = await requestExport();
        if (response.status === 401 && await refreshAuthSession()) {
          response = await requestExport();
        }
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload.error || "Export impossible.");
        }
        const blob = new Blob([localizeCsv(await response.text())], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `suivi-abonnements-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        // The API stops at 10,000 orders, most recent first, and says so in
        // this header. The toast announces it once; the warning stays on screen.
        if (response.headers.get("X-Export-Truncated") === "true") {
          const warning = t("Export limité aux 10 000 commandes les plus récentes : les plus anciennes n’y figurent pas.");
          if (exportStatus) exportStatus.textContent = warning;
          showToast(warning);
        } else {
          showToast("Le fichier Excel est prêt");
        }
        loadAdminAudit();
      } catch (error) {
        showToast(error.message || "Export impossible");
      } finally {
        button.disabled = false;
        button.innerHTML = originalLabel;
      }
    }

    // The restocked row and its button leave the list: focus moves to the next
    // profile to clean up, else to the empty state or the « À nettoyer »
    // filter. After a failure, focus returns to the same button for a retry.
    // The toast already announces the outcome once.
    function focusAfterRestock(stockId, queue, restocked) {
      const list = document.getElementById("admin-inventory-list");
      const active = document.activeElement;
      if (active && active !== document.body && !list?.contains(active)) return;
      const usable = id => {
        const target = list?.querySelector(`.admin-restock-stock[data-stock-id="${CSS.escape(id)}"]`);
        return target && !target.disabled && target.getClientRects().length ? target : null;
      };
      const index = queue.indexOf(stockId);
      const candidates = restocked
        ? [...queue.slice(index + 1), ...queue.slice(0, Math.max(index, 0)).reverse()]
        : [stockId, ...queue.slice(index + 1), ...queue.slice(0, Math.max(index, 0)).reverse()];
      for (const id of candidates) {
        const target = usable(id);
        if (target) return target.focus();
      }
      const empty = list?.querySelector("[data-stock-empty]");
      if (empty) return empty.focus();
      document.querySelector('.admin-stock-filter[data-stock-filter="cleanup"]')?.focus();
    }

    async function loadAdminInventory() {
      const list = document.getElementById("admin-inventory-list");
      if (!list || getCurrentUser()?.is_admin !== true) return;
      try {
        const showCleanupOnly = adminStockFilter === "cleanup";
        const request = ++adminInventoryRequest;
        // The server filters the cleanup queue and counts both totals over the
        // whole stock. An API without counts falls back to the rows received.
        const result = await apiRequest(showCleanupOnly ? "/admin/inventory?view=cleanup" : "/admin/inventory");
        if (request !== adminInventoryRequest) return;
        adminInventory = (Array.isArray(result.inventory) ? result.inventory : []).filter(
          item => String(item?.service || "").trim().toLowerCase() === "netflix",
        );
        const cleanupProfiles = adminInventory.filter(item => item.awaiting_cleanup);
        const counted = value => Number.isInteger(value) && value >= 0 ? value : null;
        const availableCount = counted(result.counts?.available) ?? adminInventory.filter(item => !item.is_used).length;
        const cleanupCount = counted(result.counts?.cleanup) ?? cleanupProfiles.length;
        document.getElementById("admin-stock-count").textContent = t("{count} disponible(s)", { count: formatLocalizedNumber(availableCount) });
        document.getElementById("admin-stock-cleanup-count").textContent = formatLocalizedNumber(cleanupCount);
        document.querySelectorAll(".admin-stock-filter").forEach(button => {
          button.setAttribute("aria-pressed", String(button.dataset.stockFilter === adminStockFilter));
        });
        // The cleanup view keeps the grouping by account and opens each group.
        list.innerHTML = groupInventoryByAccount(showCleanupOnly ? cleanupProfiles : adminInventory).map((group, groupIndex) => {
          const accountKey = group.email || String(group.profiles[0].id);
          const isExpanded = showCleanupOnly || expandedStockAccounts.has(accountKey);
          const profilesId = `admin-stock-account-profiles-${groupIndex}`;
          const available = group.profiles.filter(item => !item.is_used).length;
          const header = `<article class="overflow-hidden rounded-2xl border border-black/10 bg-white"><header class="flex flex-col gap-3 bg-ivory p-4 sm:p-5"><div class="flex flex-wrap items-center gap-2"><strong class="font-title text-sm">Netflix Premium</strong><span class="rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-bold text-blue-700">${t("Connexion OTP")}</span><span class="rounded-full bg-green-50 px-2.5 py-1 text-[10px] font-bold text-green-700">${formatLocalizedNumber(available)} / ${formatLocalizedNumber(group.profiles.length)} ${t("Profils disponibles")}</span></div><p class="break-all text-sm font-semibold text-black/70" dir="ltr">${escapeHTML(group.email)}</p><div class="flex flex-wrap gap-2"><button class="admin-test-stock-mailbox min-h-11 rounded-xl border border-sand/70 bg-[#FFF8EE] px-4 text-xs font-bold text-[#7A4B20] transition hover:bg-sand/25" type="button" data-stock-id="${escapeHTML(group.profiles[0].id)}"><i class="fa-regular fa-envelope mr-2" aria-hidden="true"></i>${t("Tester la boîte")}</button><button class="admin-add-profiles-to-account min-h-11 rounded-xl border border-black/15 px-4 text-xs font-bold" type="button" data-account-email="${escapeHTML(group.email)}">${t("Ajouter des profils")}</button><button class="admin-toggle-stock-profiles min-h-11 rounded-xl border border-black/15 bg-white px-4 text-xs font-bold" type="button" aria-expanded="${isExpanded}" aria-controls="${profilesId}" data-account-key="${escapeHTML(accountKey)}"><span>${t(isExpanded ? "Masquer les profils" : "Afficher les profils")}</span><i class="fa-solid fa-chevron-down ml-2 ${isExpanded ? "rotate-180" : ""}" aria-hidden="true"></i></button></div></header><div id="${profilesId}" class="divide-y divide-black/10 ${isExpanded ? "" : "hidden"}">`;
          const profiles = group.profiles.map(item => {
          const deletionRequiresDisconnect = Boolean(item.is_used && (item.releasable || item.awaiting_cleanup));
          const deleteButton = item.is_used && !item.releasable && !item.awaiting_cleanup
            ? `<button class="min-h-11 cursor-not-allowed rounded-xl border border-black/10 px-4 text-xs font-bold text-black/30" type="button" disabled title="${escapeHTML(t("L'abonnement est encore actif. La suppression sera disponible après son expiration."))}"><i class="fa-regular fa-trash-can mr-2" aria-hidden="true"></i>Supprimer</button>`
            : `<button class="admin-delete-stock min-h-11 rounded-xl border border-red-200 px-4 text-xs font-bold text-red-700 transition hover:bg-red-50" type="button" data-stock-id="${escapeHTML(item.id)}" data-confirm-disconnected="${deletionRequiresDisconnect}"><i class="fa-regular fa-trash-can mr-2" aria-hidden="true"></i>Supprimer</button>`;
          const manualAssignButton = !item.is_used
            ? `<button class="admin-manual-assign-stock min-h-11 rounded-xl border border-blue-200 bg-blue-50 px-4 text-xs font-bold text-blue-800 transition hover:bg-blue-100" type="button" data-stock-id="${escapeHTML(item.id)}"><i class="fa-solid fa-link mr-2" aria-hidden="true"></i>Attribution manuelle</button>`
            : "";
          return `<div class="p-4 sm:p-5" data-profile-id="${escapeHTML(item.id)}">
          <div class="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div class="min-w-0"><div class="flex flex-wrap items-center gap-2"><strong class="font-title text-sm">${escapeHTML(item.profile_name || t("Profil non renseigné"))}</strong>${item.awaiting_cleanup ? `<span class="rounded-full bg-red-50 px-2.5 py-1 text-[10px] font-bold text-red-700">${t("À nettoyer")}</span>` : `<span class="rounded-full px-2.5 py-1 text-[10px] font-bold ${item.is_used ? "bg-sand/20 text-[#7A4B20]" : "bg-green-50 text-green-700"}">${item.is_used ? "Attribué" : "Disponible"}</span>`}${item.releasable ? '<span class="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800">À libérer</span>' : ""}</div><p class="mt-1 text-xs leading-5 text-black/60">${item.profile_pin ? `PIN <bdi>${escapeHTML(item.profile_pin)}</bdi> · ` : ""}${t("Ajouté")} ${formatDateTime(item.created_at)}</p>${item.awaiting_cleanup ? `<p class="mt-1 break-all text-[11px] text-red-800">${t("Commande annulée")} : <bdi dir="ltr">${escapeHTML(item.cleanup_order_id || "—")}</bdi> · ${t("Annulée le")} ${formatDateTime(item.cleanup_requested_at)}</p>` : ""}${item.assigned_order_id ? `<p class="mt-1 break-all text-[11px] text-black/60">Commande : ${escapeHTML(item.assigned_order_id)}${item.order_status ? ` · ${escapeHTML(item.order_status)}` : ""}${item.order_expires_at ? ` · expiration ${formatDateTime(item.order_expires_at)}` : ""}</p>` : ""}</div>
            <div class="flex flex-wrap gap-2"><button class="admin-edit-stock min-h-11 rounded-xl border border-black/15 px-4 text-xs font-bold transition hover:border-graphite hover:bg-graphite hover:text-white" type="button" data-stock-id="${escapeHTML(item.id)}"><i class="fa-solid fa-pen mr-2" aria-hidden="true"></i>Modifier</button>${manualAssignButton}${item.awaiting_cleanup ? `<button class="admin-restock-stock min-h-11 rounded-xl border border-green-300 bg-green-50 px-4 text-xs font-bold text-green-800 transition hover:bg-green-100" type="button" data-stock-id="${escapeHTML(item.id)}" data-account-email="${escapeHTML(group.email || item.account_email || "")}" data-profile-name="${escapeHTML(item.profile_name || "")}"><i class="fa-solid fa-broom mr-2" aria-hidden="true"></i>${t("Nettoyage terminé — remettre en stock")}</button>` : ""}${item.releasable ? `<button class="admin-release-stock min-h-11 rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-bold text-amber-900 transition hover:bg-amber-100" type="button" data-stock-id="${escapeHTML(item.id)}"><i class="fa-solid fa-rotate mr-2" aria-hidden="true"></i>Libérer</button>` : ""}${deleteButton}</div>
          </div>
        </div>`;
          }).join("");
          return `${header}${profiles}</div></article>`;
        }).join("") || `<p class="py-10 text-center text-sm text-black/60" tabindex="-1" data-stock-empty>${t(showCleanupOnly ? "Aucun profil à nettoyer." : "Aucun compte en stock.")}</p>`;
        if (result.truncated === true) {
          list.insertAdjacentHTML("afterbegin", `<p class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900" data-stock-truncated>${t("Liste incomplète : seuls les 20 000 profils les plus récents sont affichés. Les compteurs portent sur tout le stock.")}</p>`);
        }
        list.querySelectorAll(".admin-restock-stock").forEach(button => {
          button.addEventListener("click", async () => {
            const confirmation = t("Confirme que le profil {profile} du compte {account} a été nettoyé : sessions fermées et profil réinitialisé. Il redeviendra disponible et pourra être attribué immédiatement.", {
              profile: button.dataset.profileName || t("Profil non renseigné"),
              account: button.dataset.accountEmail || "—",
            });
            if (!window.confirm(confirmation)) return;
            // Disabled at once so a double click sends a single confirmation.
            button.disabled = true;
            const stockId = button.dataset.stockId;
            const queue = [...list.querySelectorAll(".admin-restock-stock")].map(other => other.dataset.stockId);
            let restocked = false;
            try {
              const result = await apiRequest(`/admin/inventory/${encodeURIComponent(stockId)}/restock`, {
                method: "POST",
                body: JSON.stringify({ confirm_cleaned: true })
              });
              restocked = true;
              const fulfilled = Number(result.stock_reconciliation?.fulfilled || 0);
              showToast(fulfilled > 0 ? "Profil remis en stock et attribué à une commande payée" : "Profil remis en stock");
            } catch (error) {
              showToast(error.message || "Remise en stock impossible");
            }
            await Promise.all([loadAdminInventory(), loadAdminOverview(), loadAdminAudit(), loadAdminOrders()]);
            focusAfterRestock(stockId, queue, restocked);
          });
        });
        list.querySelectorAll(".admin-toggle-stock-profiles").forEach(button => {
          button.addEventListener("click", () => {
            const expanded = button.getAttribute("aria-expanded") !== "true";
            const profiles = document.getElementById(button.getAttribute("aria-controls"));
            button.setAttribute("aria-expanded", String(expanded));
            button.querySelector("span").textContent = t(expanded ? "Masquer les profils" : "Afficher les profils");
            button.querySelector("i").classList.toggle("rotate-180", expanded);
            profiles.classList.toggle("hidden", !expanded);
            if (expanded) expandedStockAccounts.add(button.dataset.accountKey);
            else expandedStockAccounts.delete(button.dataset.accountKey);
          });
        });
        list.querySelectorAll(".admin-add-profiles-to-account").forEach(button => {
          button.addEventListener("click", () => {
            const form = document.getElementById("admin-stock-form");
            form.elements.account_email.value = button.dataset.accountEmail;
            form.scrollIntoView({ behavior: scrollMotion(), block: "start" });
            form.querySelector('[name="profile_name"]')?.focus({ preventScroll: true });
          });
        });
        list.querySelectorAll(".admin-edit-stock").forEach(button => {
          button.addEventListener("click", () => openAdminStockEditor(button.dataset.stockId, button));
        });
        list.querySelectorAll(".admin-manual-assign-stock").forEach(button => {
          button.addEventListener("click", () => openAdminManualAssignment(button.dataset.stockId, button));
        });
        list.querySelectorAll(".admin-test-stock-mailbox").forEach(button => {
          button.addEventListener("click", async () => {
            const original = button.innerHTML;
            button.disabled = true;
            button.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-2" aria-hidden="true"></i>Test en cours';
            try {
              const result = await apiRequest(`/admin/inventory/${encodeURIComponent(button.dataset.stockId)}/test-mailbox`, { method: "POST" });
              showToast(`Boîte connectée · ${formatLocalizedNumber(Number(result.messages || 0))} message(s)`);
            } catch (error) {
              showToast(error.message || "Connexion à la boîte impossible");
            } finally {
              button.disabled = false;
              button.innerHTML = original;
            }
          });
        });
        list.querySelectorAll(".admin-delete-stock").forEach(button => {
          button.addEventListener("click", async () => {
            const confirmDisconnected = button.dataset.confirmDisconnected === "true";
            const confirmationMessage = confirmDisconnected
              ? t("Confirme que l'ancien client a été déconnecté. Ce profil sera supprimé définitivement du stock.")
              : t("Supprimer ce compte non attribué du stock ?");
            if (!window.confirm(confirmationMessage)) return;
            button.disabled = true;
            try {
              await apiRequest(`/admin/inventory/${encodeURIComponent(button.dataset.stockId)}`, {
                method: "DELETE",
                body: JSON.stringify({ confirm_disconnected: confirmDisconnected })
              });
              showToast("Compte retiré du stock");
              await Promise.all([loadAdminInventory(), loadAdminOverview(), loadAdminAudit()]);
            } catch (error) {
              showToast(error.message || "Suppression impossible");
              button.disabled = false;
            }
          });
        });
        list.querySelectorAll(".admin-release-stock").forEach(button => {
          button.addEventListener("click", async () => {
            if (!window.confirm(t("Confirme que l’ancien client a été déconnecté de ce profil. Le profil pourra être réattribué immédiatement à la plus ancienne commande payée en attente."))) return;
            button.disabled = true;
            try {
              const result = await apiRequest(`/admin/inventory/${encodeURIComponent(button.dataset.stockId)}/release`, {
                method: "POST",
                body: JSON.stringify({ confirm_disconnected: true })
              });
              const fulfilled = Number(result.stock_reconciliation?.fulfilled || 0);
              showToast(fulfilled > 0 ? "Profil libéré et réattribué à une commande payée" : "Profil libéré et remis en stock");
              await Promise.all([loadAdminInventory(), loadAdminOverview(), loadAdminAudit(), loadAdminOrders()]);
            } catch (error) {
              showToast(error.message || "Libération impossible");
              button.disabled = false;
            }
          });
        });
      } catch (error) {
        list.innerHTML = `<p class="rounded-xl bg-red-50 p-4 text-sm text-red-800">${escapeHTML(error.message || "Chargement impossible.")}</p>`;
      }
    }

    function showAdminStockDialog(dialog, opener) {
      // Native dialogs restore the focus captured when showModal runs.
      opener.focus({ preventScroll: true });
      dialog.showModal();
    }

    async function openAdminManualAssignment(stockId, opener) {
      const dialog = document.getElementById("admin-assignment-dialog");
      const form = document.getElementById("admin-assignment-form");
      const select = document.getElementById("admin-assignment-order");
      const empty = document.getElementById("admin-assignment-empty");
      const feedback = document.getElementById("admin-assignment-feedback");
      const submit = document.getElementById("admin-assignment-submit");
      if (!dialog || !form || !select || !empty || !submit) return;
      form.elements.inventory_id.value = stockId;
      select.innerHTML = `<option value="">${escapeHTML(t("Chargement des commandes…"))}</option>`;
      select.disabled = true;
      submit.disabled = true;
      empty.classList.add("hidden");
      if (feedback) feedback.className = "mt-4 hidden rounded-xl px-4 py-3 text-sm";
      showAdminStockDialog(dialog, opener);
      try {
        const result = await apiRequest(`/admin/inventory/${encodeURIComponent(stockId)}/assignment-options`);
        const orders = Array.isArray(result.orders) ? result.orders : [];
        select.innerHTML = orders.map(order => {
          const items = Array.isArray(order.items) ? order.items : [];
          const summary = items.map(item => `${item.name || item.service || "Netflix"} x${Number(item.quantity || 1)}`).join(", ");
          return `<option value="${escapeHTML(order.order_id)}">${escapeHTML(order.order_id)} · ${escapeHTML(order.assigned_email || order.customer_whatsapp || "")} · ${escapeHTML(summary)}</option>`;
        }).join("");
        if (orders.length === 0) {
          select.innerHTML = `<option value="">${escapeHTML(t("Aucune commande Netflix payée n’attend actuellement ce profil."))}</option>`;
          empty.classList.remove("hidden");
        } else {
          submit.disabled = false;
        }
      } catch (error) {
        select.innerHTML = `<option value="">${escapeHTML(t("Impossible de charger les commandes."))}</option>`;
        if (feedback) {
          feedback.textContent = error.message || t("Impossible de charger les commandes.");
          feedback.className = "mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800";
        }
      } finally {
        select.disabled = false;
      }
    }

    const adminAssignmentDialog = document.getElementById("admin-assignment-dialog");
    const closeAdminAssignmentDialog = () => adminAssignmentDialog?.open && adminAssignmentDialog.close();
    document.getElementById("admin-assignment-dialog-close")?.addEventListener("click", closeAdminAssignmentDialog);
    document.getElementById("admin-assignment-dialog-cancel")?.addEventListener("click", closeAdminAssignmentDialog);
    adminAssignmentDialog?.addEventListener("click", event => {
      if (event.target === adminAssignmentDialog) closeAdminAssignmentDialog();
    });
    document.getElementById("admin-assignment-form")?.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = document.getElementById("admin-assignment-submit");
      const feedback = document.getElementById("admin-assignment-feedback");
      const inventoryId = String(form.elements.inventory_id.value || "");
      const orderId = String(form.elements.order_id.value || "");
      if (!inventoryId || !orderId || !button) return;
      button.disabled = true;
      try {
        await apiRequest(`/admin/inventory/${encodeURIComponent(inventoryId)}/assign`, {
          method: "POST",
          body: JSON.stringify({ order_id: orderId }),
        });
        showToast(t("Profil attribué à la commande"));
        closeAdminAssignmentDialog();
        await Promise.all([loadAdminInventory(), loadAdminOverview(), loadAdminOrders(), loadAdminAudit()]);
      } catch (error) {
        if (feedback) {
          feedback.textContent = error.message || t("Attribution impossible.");
          feedback.className = "mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800";
        }
        button.disabled = false;
      }
    });

    function openAdminStockEditor(stockId, opener) {
      const item = adminInventory.find(entry => String(entry.id) === String(stockId));
      const dialog = document.getElementById("admin-stock-dialog");
      const form = document.getElementById("admin-stock-edit-form");
      if (!item || !dialog || !form) return;
      form.reset();
      form.elements.id.value = item.id;
      form.elements.account_email.value = item.account_email || "";
      form.elements.profile_name.value = item.profile_name || "";
      form.elements.profile_pin.value = item.profile_pin || "";
      const feedback = document.getElementById("admin-stock-edit-feedback");
      if (feedback) feedback.className = "mt-4 hidden rounded-xl px-4 py-3 text-sm";
      showAdminStockDialog(dialog, opener);
    }

    async function loadAdminPromos() {
      const list = document.getElementById("admin-promos-list");
      if (!list || getCurrentUser()?.is_admin !== true) return;
      try {
        const result = await apiRequest("/admin/promo-codes");
        const promos = Array.isArray(result.promo_codes) ? result.promo_codes : [];
        list.innerHTML = promos.map(promo => `<article class="rounded-2xl border border-black/10 p-5">
          <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div><div class="flex flex-wrap items-center gap-2"><strong class="font-title text-lg tracking-[0.12em]">${escapeHTML(promo.masked_code)}</strong><span class="rounded-full px-2.5 py-1 text-[10px] font-bold ${promo.active ? "bg-green-50 text-green-700" : "bg-black/5 text-black/60"}">${promo.active ? "Actif" : "Inactif"}</span></div><p class="mt-2 text-sm text-black/60">${Number(promo.discount_value || 0)} % · ${(promo.services || []).map(escapeHTML).join(", ") || "Toute la boutique"}</p></div>
            <button class="admin-toggle-promo min-h-11 rounded-xl border border-black/15 px-4 text-xs font-bold hover:border-aura hover:text-aura" type="button" data-promo-id="${escapeHTML(promo.id)}" data-active="${promo.active}">${promo.active ? "Désactiver" : "Réactiver"}</button>
          </div>
          <div class="mt-5 grid grid-cols-2 gap-3 border-t border-black/10 pt-5 sm:grid-cols-4">
            <div><p class="text-[10px] font-bold uppercase tracking-wide text-black/60">Ventes</p><p class="mt-1 font-title text-xl font-extrabold">${Number(promo.sales_count || 0)}</p></div>
            <div><p class="text-[10px] font-bold uppercase tracking-wide text-black/60">Revenu généré</p><p class="mt-1 font-title text-xl font-extrabold">${formatPrice(Number(promo.revenue_amount || 0))}</p></div>
            <div><p class="text-[10px] font-bold uppercase tracking-wide text-black/60">Réductions</p><p class="mt-1 font-title text-xl font-extrabold">${formatPrice(Number(promo.discount_total || 0))}</p></div>
            <div><p class="text-[10px] font-bold uppercase tracking-wide text-black/60">Dernière vente</p><p class="mt-1 text-xs font-semibold">${formatDateTime(promo.last_used_at)}</p></div>
          </div>
        </article>`).join("") || '<p class="py-10 text-center text-sm text-black/60">Aucun code promo créé.</p>';
        list.querySelectorAll(".admin-toggle-promo").forEach(button => {
          button.addEventListener("click", async () => {
            button.disabled = true;
            try {
              await apiRequest(`/admin/promo-codes/${encodeURIComponent(button.dataset.promoId)}`, {
                method: "PATCH",
                body: JSON.stringify({ active: button.dataset.active !== "true" })
              });
              await Promise.all([loadAdminPromos(), loadAdminAudit()]);
            } catch (error) {
              showToast(error.message || "Modification impossible");
              button.disabled = false;
            }
          });
        });
      } catch (error) {
        list.innerHTML = `<p class="rounded-xl bg-red-50 p-4 text-sm text-red-800">${escapeHTML(error.message || "Chargement impossible.")}</p>`;
      }
    }

    function adminAuditActionLabel(action) {
      const labels = {
        admin_login: "Connexion administrateur",
        admin_orders_export: "Export du suivi des commandes",
        admin_phone_order_create: "Commande créée par téléphone",
        admin_baridimob_payment: "Virement BaridiMob confirmé",
        admin_order_status_update: "Mise à jour du statut d’une commande",
        admin_inventory_create: "Ajout de comptes au stock",
        admin_inventory_delete: "Suppression d’un compte du stock",
        admin_inventory_update: "Modification d’un compte en stock",
        admin_inventory_release: "Libération et réattribution d’un profil Netflix",
        admin_inventory_cleanup_restock: "Remise en stock d’un profil Netflix nettoyé",
        admin_inventory_mailbox_test: "Test de connexion de la boîte Netflix",
        admin_promo_create: "Création d’un code promo",
        admin_promo_update: "Modification d’un code promo",
        admin_promo_deactivate: "Désactivation d’un code promo",
        admin_review_moderation: "Validation d’un avis client",
      };
      return t(labels[action] || "Action administrative");
    }

    function adminAuditTargetLabel(targetType) {
      const labels = {
        auth: "Authentification",
        orders: "Commandes",
        order: "Commande",
        inventory: "Stock",
        promo_code: "Code promo",
        review: "Avis client",
      };
      return t(labels[targetType] || "Système");
    }

    async function loadAdminAudit() {
      const list = document.getElementById("admin-audit-list");
      if (!list || getCurrentUser()?.is_admin !== true) return;
      try {
        const result = await apiRequest("/admin/audit-logs?limit=50");
        const events = Array.isArray(result.events) ? result.events : [];
        list.innerHTML = events.map(event => `<article class="flex min-w-0 gap-4 rounded-2xl border border-black/10 p-4">
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-black/5 text-black/55"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i></span>
          <div class="min-w-0"><p class="font-title text-sm font-bold">${escapeHTML(adminAuditActionLabel(event.action))}</p><p class="mt-1 text-xs text-black/60 [overflow-wrap:anywhere]">${escapeHTML(adminAuditTargetLabel(event.target_type))}${event.target_id ? ` · <bdi dir="ltr">${escapeHTML(event.target_id)}</bdi>` : ""}</p><p class="mt-1 text-[11px] text-black/60">${formatDateTime(event.created_at)}</p></div>
        </article>`).join("") || '<p class="py-10 text-center text-sm text-black/60">Aucune activité récente.</p>';
      } catch (error) {
        list.innerHTML = `<p class="rounded-xl bg-red-50 p-4 text-sm text-red-800">${escapeHTML(error.message || "Chargement impossible.")}</p>`;
      }
    }

    async function loadAdminDashboard({ refresh = false } = {}) {
      if (getCurrentUser()?.is_admin !== true) return;
      if (adminLoaded && !refresh) return true;
      if (!await adminSecurity.load({ refresh }) || getCurrentUser()?.is_admin !== true) {
        adminLoaded = false;
        return false;
      }
      adminLoaded = true;
      setAdminFeedback("");
      const results = await Promise.allSettled([
        loadAdminOverview(),
        loadAdminOrders(),
        loadAdminInventory(),
        loadAdminPromos(),
        adminReviews.load(),
        loadAdminAudit()
      ]);
      if (results.some(result => result.status === "rejected")) {
        setAdminFeedback("Certaines données n’ont pas pu être actualisées. Réessaie dans quelques instants.");
      }
      return true;
    }

    const adminTabList = document.querySelector("#admin-tabs [role=tablist]");
    adminTabList.addEventListener("click", event => {
      const tab = event.target.closest(".admin-tab");
      if (tab) activateAdminTab(tab.dataset.adminTab);
    });
    adminTabList.addEventListener("keydown", event => {
      const tabs = [...adminTabList.querySelectorAll(".admin-tab:not(.hidden)")];
      const current = tabs.indexOf(event.target);
      if (current < 0) return;
      const step = document.documentElement.dir === "rtl" ? -1 : 1;
      const targets = {
        ArrowRight: (current + step + tabs.length) % tabs.length,
        ArrowLeft: (current - step + tabs.length) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const next = targets[event.key];
      if (next === undefined) return;
      event.preventDefault();
      tabs.forEach((tab, index) => tab.tabIndex = index === next ? 0 : -1);
      tabs[next].focus();
    });
    adminTabList.addEventListener("focusout", event => {
      if (adminTabList.contains(event.relatedTarget)) return;
      adminTabList.querySelectorAll(".admin-tab").forEach(tab => {
        tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
      });
    });
    document.querySelectorAll(".admin-open-tab").forEach(button => {
      button.addEventListener("click", () => activateAdminTab(button.dataset.targetTab));
    });
    document.getElementById("admin-refresh")?.addEventListener("click", async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        if (await loadAdminDashboard({ refresh: true })) showToast("Tableau de bord actualisé");
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById("admin-revenue-filter")?.addEventListener("submit", async event => {
      event.preventDefault();
      const button = document.getElementById("admin-revenue-apply");
      if (button) button.disabled = true;
      try {
        await loadAdminOverview();
        setAdminRevenueFeedback("Période actualisée.");
      } catch (error) {
        setAdminRevenueFeedback(error.message || "Impossible de charger cette période.", true);
        const chart = document.getElementById("admin-revenue-chart");
        if (chart) chart.innerHTML = '<p class="grid min-h-56 place-items-center text-sm text-red-700">Impossible de charger les revenus.</p>';
      } finally {
        if (button) button.disabled = false;
      }
    });
    ["admin-revenue-start", "admin-revenue-end"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", () => {
        adminRevenueReport = null;
        const exportButton = document.getElementById("admin-revenue-export");
        if (exportButton) exportButton.disabled = true;
        setAdminRevenueFeedback("Cliquez sur Afficher pour appliquer cette période.");
      });
    });
    document.getElementById("admin-revenue-export")?.addEventListener("click", downloadAdminRevenueExport);
    document.getElementById("admin-order-filters")?.addEventListener("submit", event => {
      event.preventDefault();
      adminOrdersPage = 1;
      loadAdminOrders();
    });
    document.getElementById("admin-orders-export")?.addEventListener("click", downloadAdminOrdersExport);
    document.getElementById("admin-orders-prev")?.addEventListener("click", () => {
      if (adminOrdersPage <= 1) return;
      adminOrdersPage -= 1;
      loadAdminOrders();
    });
    document.getElementById("admin-orders-next")?.addEventListener("click", () => {
      if (adminOrdersPage >= adminOrdersTotalPages) return;
      adminOrdersPage += 1;
      loadAdminOrders();
    });
    const stockProfiles = document.getElementById("admin-stock-profiles");
    const addStockProfileButton = document.getElementById("admin-add-stock-profile");
    function syncStockProfileRows() {
      const rows = [...stockProfiles.querySelectorAll("[data-stock-profile]")];
      addStockProfileButton.disabled = rows.length >= 5;
      rows.forEach((row, index) => {
        row.querySelector("[data-profile-number]").textContent = `${t("Profil")} ${formatLocalizedNumber(index + 1)}`;
        row.querySelector("[data-remove-stock-profile]").disabled = rows.length === 1;
      });
    }
    function addStockProfileRow() {
      if (!stockProfiles || stockProfiles.children.length >= 5) return;
      const row = document.createElement("div");
      row.dataset.stockProfile = "";
      row.className = "min-w-0 rounded-xl border border-white/15 p-3";
      row.innerHTML = `<div class="mb-3 flex items-center justify-between gap-2"><span data-profile-number class="text-xs font-bold"></span><button data-remove-stock-profile type="button" class="min-h-11 px-2 text-xs text-ivory/60 disabled:opacity-30">${t("Retirer le profil")}</button></div><div class="grid min-w-0 gap-3 sm:grid-cols-2"><label class="grid min-w-0 gap-2 text-xs font-bold">${t("Nom du profil")}<input name="profile_name" required maxlength="80" autocomplete="off" class="min-h-11 min-w-0 w-full rounded-xl border border-white/15 bg-white/5 px-3 text-sm font-normal text-white outline-none focus:border-aura" type="text"></label><label class="grid min-w-0 gap-2 text-xs font-bold">PIN<input name="profile_pin" required inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" autocomplete="off" class="min-h-11 min-w-0 w-full rounded-xl border border-white/15 bg-white/5 px-3 text-sm font-normal text-white outline-none focus:border-aura" type="password"></label></div>`;
      stockProfiles.append(row);
      syncStockProfileRows();
    }
    function resetStockProfileRows() {
      stockProfiles.replaceChildren();
      addStockProfileRow();
    }
    addStockProfileButton?.addEventListener("click", addStockProfileRow);
    stockProfiles?.addEventListener("click", event => {
      const button = event.target.closest("[data-remove-stock-profile]");
      if (!button || stockProfiles.children.length <= 1) return;
      button.closest("[data-stock-profile]").remove();
      syncStockProfileRows();
    });
    if (stockProfiles) resetStockProfileRows();

    document.getElementById("admin-stock-form")?.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      const feedback = document.getElementById("admin-stock-form-feedback");
      button.disabled = true;
      try {
        const profiles = [...stockProfiles.querySelectorAll("[data-stock-profile]")].map(row => ({
          profile_name: row.querySelector('[name="profile_name"]').value.trim(),
          profile_pin: row.querySelector('[name="profile_pin"]').value.trim(),
        }));
        const values = groupedInventoryPayload(form.elements.account_email.value, profiles, form.elements.manual_assignment.checked);
        const result = await apiRequest("/admin/inventory", { method: "POST", body: JSON.stringify(values) });
        const accountEmail = String(values.account_email || "");
        form.reset();
        resetStockProfileRows();
        const emailInput = form.elements.namedItem("account_email");
        if (emailInput) emailInput.value = accountEmail;
        const fulfilled = Number(result.stock_reconciliation?.fulfilled || 0);
        feedback.textContent = result.manual_assignment
          ? t("Profils ajoutés au stock. Choisis les commandes avec Attribution manuelle.")
          : fulfilled > 0
          ? t("Profils ajoutés au stock. Les commandes payées en attente ont été traitées.")
          : t("Profils ajoutés au stock.");
        feedback.className = "mt-3 text-xs text-green-300";
        await Promise.all([loadAdminInventory(), loadAdminOverview(), loadAdminAudit()]);
      } catch (error) {
        feedback.textContent = error.message || "Ajout impossible.";
        feedback.className = "mt-3 text-xs text-red-300";
      } finally {
        button.disabled = false;
      }
    });
    document.querySelectorAll(".admin-stock-filter").forEach(button => {
      button.addEventListener("click", () => {
        adminStockFilter = button.dataset.stockFilter === "cleanup" ? "cleanup" : "all";
        document.querySelectorAll(".admin-stock-filter").forEach(other => {
          other.setAttribute("aria-pressed", String(other === button));
        });
        void loadAdminInventory();
      });
    });
    const adminStockDialog = document.getElementById("admin-stock-dialog");
    const closeAdminStockDialog = () => adminStockDialog?.open && adminStockDialog.close();
    document.getElementById("admin-stock-dialog-close")?.addEventListener("click", closeAdminStockDialog);
    document.getElementById("admin-stock-dialog-cancel")?.addEventListener("click", closeAdminStockDialog);
    adminStockDialog?.addEventListener("click", event => {
      if (event.target === adminStockDialog) closeAdminStockDialog();
    });
    document.getElementById("admin-stock-edit-form")?.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      const feedback = document.getElementById("admin-stock-edit-feedback");
      const values = Object.fromEntries(new FormData(form));
      const stockId = String(values.id || "");
      delete values.id;
      button.disabled = true;
      if (feedback) feedback.className = "mt-4 hidden rounded-xl px-4 py-3 text-sm";
      try {
        await apiRequest(`/admin/inventory/${encodeURIComponent(stockId)}`, {
          method: "PUT",
          body: JSON.stringify(values),
        });
        if (feedback) {
          feedback.textContent = "Compte mis à jour.";
          feedback.className = "mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-800";
        }
        await Promise.all([loadAdminInventory(), loadAdminOverview(), loadAdminAudit()]);
        window.setTimeout(closeAdminStockDialog, 450);
      } catch (error) {
        if (feedback) {
          feedback.textContent = error.message || "Modification impossible.";
          feedback.className = "mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800";
        }
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById("admin-promo-form")?.addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type="submit"]');
      const feedback = document.getElementById("admin-promo-form-feedback");
      const data = new FormData(form);
      const payload = {
        code: String(data.get("code") || "").trim().toUpperCase(),
        discount_type: "percentage",
        discount_value: Number(data.get("discount_value")),
        max_uses: data.get("max_uses") ? Number(data.get("max_uses")) : null,
        max_uses_per_client: data.get("max_uses_per_client") ? Number(data.get("max_uses_per_client")) : null,
        starts_at: data.get("starts_at") ? new Date(String(data.get("starts_at"))).toISOString() : null,
        ends_at: data.get("ends_at") ? new Date(String(data.get("ends_at"))).toISOString() : null,
        services: data.getAll("services")
      };
      button.disabled = true;
      try {
        const result = await apiRequest("/admin/promo-codes", { method: "POST", body: JSON.stringify(payload) });
        form.reset();
        feedback.textContent = `Code créé : ${result.code}. Copie-le maintenant, il ne sera plus réaffiché.`;
        feedback.className = "mt-3 text-xs font-bold text-green-300";
        await Promise.all([loadAdminPromos(), loadAdminAudit()]);
      } catch (error) {
        feedback.textContent = error.message || "Création impossible.";
        feedback.className = "mt-3 text-xs text-red-300";
      } finally {
        button.disabled = false;
      }
    });

    return {
      loadAdminDashboard,
      syncStockProfileRows() { if (stockProfiles) syncStockProfileRows(); },
      // The account changed or signed out: reload the dashboard next time.
      invalidate() {
        adminLoaded = false;
        clearTimeout(searchTimer);
        closeSuggestions();
        selectCustomer(null);
        orderSearch.value = "";
        document.getElementById("admin-orders-list")?.replaceChildren();
        ++adminOrdersLoad;
      },
      clearRevenueReport() { adminRevenueReport = null; },
      resetSecurity() { adminSecurity.reset(); },
    };
}
