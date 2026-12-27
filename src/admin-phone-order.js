import { customerPicker } from "./admin-customer-picker.js";
import { t } from "./i18n.js";

// Require the full number before searching. Do not truncate excess digits.
export function orderPhone(value) {
  const text = value.trim();
  if (text.length > 32) return "";
  const local = /^(?:(?:[+]|00)?213)?0?([567]\d{8})$/.exec(text.replace(/[ .()/-]/g, ""));
  return local ? "+213" + local[1] : "";
}

export function showPhoneOrderForm({ creation, opener, apiRequest, formatPrice, localizedSubscriptionName, isCurrent, onCreated }) {
  const dialog = document.createElement("dialog");
  dialog.className = "admin-stock-dialog m-auto w-[min(94vw,480px)] rounded-3xl border border-black/10 bg-white p-0 text-graphite shadow-2xl";
  dialog.setAttribute("aria-labelledby", "phone-order-title");
  dialog.innerHTML = `
    <form class="grid gap-4 p-5 sm:p-7" autocomplete="off">
      <div>
        <h2 id="phone-order-title" class="font-title text-xl font-bold">${t("Nouvelle commande")}</h2>
        <bdi role="status" class="mt-1 block break-words text-sm font-semibold text-black/70 empty:hidden"></bdi>
      </div>
      <div class="grid min-w-0 gap-1 text-sm font-bold">
        <label for="admin-order-customer-phone">${t("Téléphone du client")}</label>
        <div class="relative min-w-0">
          <input id="admin-order-customer-phone" type="tel" name="phone" dir="ltr" required maxlength="32" class="w-full min-h-11 rounded-xl border border-black/20 px-3 font-normal">
        </div>
      </div>
      <div class="grid min-w-0 gap-1 text-sm font-bold">
        <label for="admin-order-customer-email">${t("E-mail du compte (facultatif)")}</label>
        <div class="relative min-w-0">
          <input id="admin-order-customer-email" type="email" name="email" dir="ltr" aria-describedby="email-help" maxlength="254" class="w-full min-h-11 rounded-xl border border-black/20 px-3 font-normal">
        </div>
        <span id="email-help" class="text-xs font-normal leading-5 text-black/65">${t("Sans compte Aura Stream, laisse ce champ vide. Le suivi se fait par WhatsApp.")}</span>
      </div>
      <label class="grid min-w-0 gap-1 text-sm font-bold">${t("Offre")}
        <select name="offer" required class="min-h-11 w-full min-w-0 text-sm font-normal"></select>
      </label>
      <fieldset class="hidden min-w-0 space-y-3 text-sm" disabled>
        <label class="grid min-w-0 gap-1 font-bold">${t("Nom d’utilisateur Snapchat")}
          <input name="username" dir="ltr" required maxlength="16" class="min-h-11 min-w-0 rounded-xl border border-black/20 px-3 font-normal">
        </label>
        <label class="flex items-start gap-2"><input type="checkbox" name="friend" required class="mt-1 h-4 w-4 shrink-0">${t("Le client a ajouté @aura-stream sur Snapchat.")}</label>
      </fieldset>
      <p data-credentials class="hidden text-sm text-black/70"></p>
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/5 p-3">
        <span class="text-sm font-bold">${t("En attente de paiement")}</span>
        <output class="font-title text-lg font-bold"></output>
      </div>
      <label class="flex items-start gap-2 text-sm leading-5">
        <input name="confirmed" type="checkbox" required class="mt-1 h-4 w-4 shrink-0">
        <span data-confirm-recipient></span>
      </label>
      <p role="alert" class="hidden text-sm font-bold text-red-700"></p>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class="min-h-11 rounded-xl border border-black/15 px-4 text-sm font-bold">${t("Annuler")}</button>
        <button type="submit" class="min-h-11 rounded-xl bg-graphite px-4 text-sm font-bold text-white disabled:opacity-50">${t("Créer la commande")}</button>
      </div>
    </form>`;
  const form = dialog.querySelector("form");
  const { phone, email, offer, username, friend, confirmed } = form.elements;
  const fieldset = form.querySelector("fieldset");
  const submit = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  const error = form.querySelector('[role="alert"]');
  const accountName = form.querySelector("bdi");
  let selected;
  function updateRecipient() {
    const guest = !email.value.trim();
    const shared = creation.multiple_accounts && orderPhone(phone.value) === creation.phone;
    accountName.textContent = guest && shared ? t("Plusieurs comptes correspondent à ce numéro. Vérifie l’e-mail du client ou laisse le champ vide pour une commande sans compte.")
      : guest ? t("Client sans compte") : selected?.name || "";
    form.querySelector("[data-confirm-recipient]").textContent = guest
      ? t("J’ai vérifié le numéro et l’offre. Le paiement sera confirmé séparément.")
      : t("J’ai vérifié le compte destinataire et l’offre. Le paiement sera confirmé séparément.");
    form.querySelector("[data-credentials]").textContent = guest
      ? t("Après paiement, organise l’activation avec le client par WhatsApp, puis confirme-la dans Commandes.")
      : t("Après paiement, le client renseignera ses identifiants dans Mes commandes.");
  }
  function choose(customer) {
    selected = customer;
    phone.value = customer.phone || "";
    email.value = customer.email || "";
    updateRecipient();
    confirmed.checked = false;
    error.classList.add("hidden");
  }
  choose(creation);
  const pickers = [phone, email].map(input => customerPicker(input, { apiRequest, isCurrent, choose }));
  phone.oninput = () => {
    if (selected?.phone) {
      email.value = "";
      selected = null;
    }
  };
  email.oninput = () => {
    if (selected?.id && selected.phone && email.value.trim()) phone.value = "";
    selected = null;
  };
  offer.add(new Option(t("Choisir une offre"), ""));
  for (const [name, price] of Object.entries(creation.offers)) {
    offer.add(new Option(localizedSubscriptionName(name) + " · " + formatPrice(price), name));
  }
  offer.onchange = () => {
    fieldset.disabled = !offer.value.startsWith("Snapchat");
    fieldset.classList.toggle("hidden", fieldset.disabled);
    form.querySelector("[data-credentials]").classList.toggle("hidden", !/^(Spotify|Crunchyroll)/.test(offer.value));
    form.querySelector("output").value = offer.value ? formatPrice(creation.offers[offer.value]) : "—";
  };
  offer.onchange();
  form.oninput = event => {
    if (event.target === email || event.target === phone) updateRecipient();
    if (event.target !== confirmed) confirmed.checked = false;
    error.classList.add("hidden");
  };
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
  dialog.onclose = () => {
    pickers.forEach(close => close());
    dialog.remove();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!isCurrent()) return dialog.close();
    if (submit.disabled || !confirmed.checked || !offer.value) return;
    const number = orderPhone(phone.value);
    if (!number) {
      error.textContent = t("Saisis un numéro de mobile algérien complet.");
      error.classList.remove("hidden");
      phone.focus();
      return;
    }
    const payload = {
      ...(email.value.trim()
        ? { email: email.value.trim(), ...(selected?.id && { customer_user_id: selected.id }) }
        : { guest: true }),
      phone: number, offer: offer.value,
      expected_amount: creation.offers[offer.value], confirmed: true,
      ...(!fieldset.disabled && { snapchat_username: username.value, snapchat_friend_added: friend.checked }),
    };
    const enabled = [...form.querySelectorAll("button:enabled,input:enabled,select:enabled")];
    for (const control of enabled) control.disabled = true;
    try {
      const result = await apiRequest("/admin/phone-order", { method: "POST", body: JSON.stringify(payload) });
      if (!result?.order_id || result.payment_status !== "unpaid") throw new Error();
      dialog.close();
      if (isCurrent()) onCreated(result.order_id);
    } catch (cause) {
      error.textContent = cause.status === 400 || cause.status === 409 ? cause.message
        : t("Création non confirmée. Relance la recherche avant de réessayer.");
      error.classList.remove("hidden");
      for (const control of enabled) control.disabled = false;
      confirmed.checked = false;
    }
  };
  document.body.append(dialog);
  opener.focus({ preventScroll: true });
  dialog.showModal();
  (!phone.value ? phone : offer).focus();
}
