import assert from "node:assert/strict";
import fs from "node:fs";
import { formatLocalizedDate } from "../src/i18n.js";
import { TRANSLATIONS, TRANSLATION_PHRASES } from "../src/translations.js";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8")
  .replace(/<script[\s\S]*?<\/script>/gi, "")
  .replace(/<style[\s\S]*?<\/style>/gi, "");

const decode = (value) => value
  .replaceAll("&amp;", "&")
  .replaceAll("&nbsp;", " ")
  .replaceAll("&copy;", "©")
  .replaceAll("&#39;", "'")
  .replaceAll("&quot;", '"');

const visibleText = [...html.matchAll(/>([^<>]+)</g)]
  .map((match) => decode(match[1].replace(/\s+/g, " ").trim()))
  .filter((value) => value && /[A-Za-zÀ-ÿ]/.test(value));
const translatedAttributes = [...html.matchAll(/(?:placeholder|title|aria-label)="([^"]+)"/g)]
  .map((match) => decode(match[1]));

const universalText = /^(Aura|Stream|Netflix|Spotify|Crunchyroll|Netflix Premium|Spotify Family|Crunchyroll Mega Fan|FAQ|WhatsApp|Instagram|PIN|FR|EN|AR|Français|English|العربية|Nassym|Yaker|AURA10|\d+|\d+[\d\s]* DA|[+][0-9 ]+|[•]+|#AS-.*|−?0 DA)$/;
const missingStaticTranslations = [...new Set([...visibleText, ...translatedAttributes])]
  .filter((value) => !universalText.test(value) && !TRANSLATIONS.en.has(value));

assert.deepEqual(missingStaticTranslations, [], `Missing static translations:\n${missingStaticTranslations.join("\n")}`);
assert.equal(TRANSLATIONS.en.size, TRANSLATIONS.ar.size, "English and Arabic dictionaries must have the same coverage");

for (const [source, english, arabic] of TRANSLATION_PHRASES) {
  assert.ok(source.trim(), "A source phrase cannot be empty");
  assert.ok(english.trim(), `Missing English translation for: ${source}`);
  assert.ok(arabic.trim(), `Missing Arabic translation for: ${source}`);
  assert.equal(TRANSLATIONS.en.get(source), english, `Duplicate English source phrase: ${source}`);
  assert.equal(TRANSLATIONS.ar.get(source), arabic, `Duplicate Arabic source phrase: ${source}`);
}

const requiredDynamicMessages = [
  "Connexion réussie.",
  "Création du compte impossible.",
  "Le lien de réinitialisation est invalide ou expiré.",
  "Paiement en cours de vérification",
  "Impossible de préparer le paiement",
  "En attente de stock",
  "Activation en cours",
  "Informations transmises en toute sécurité",
  "Aucun code Netflix récent n’a été trouvé.",
  "Comment se connecter ?",
  "Aucune commande ne correspond aux filtres.",
  "Compte ajouté au stock.",
  "Statut de la commande mis à jour",
  "Aucune vente sur cette période.",
  "WhatsApp est ouvert avec ton message prêt à envoyer.",
  "Connexion administrateur",
  "Export du suivi des commandes",
  "Mise à jour du statut d’une commande",
  "Ajout de comptes au stock",
  "Suppression d’un compte du stock",
  "Modification d’un compte en stock",
  "Test de connexion de la boîte Netflix",
  "Création d’un code promo",
  "Modification d’un code promo",
  "Désactivation d’un code promo",
  "Authentification",
  "Code promo",
  "Système",
  "Payé",
  "Non payé",
  "Échoué",
  "Statut de paiement inconnu",
  // API PROMO_COVERS_TOTAL error, shown by /validate-promo and /create-order.
  "Ce code couvre la totalité de la commande et ne peut pas être utilisé pour un paiement en ligne.",
  // Netflix cleanup queue: labels, confirmations and API refusals.
  "À nettoyer",
  "Commande annulée",
  "Annulée le",
  "Nettoyage terminé — remettre en stock",
  "Aucun profil à nettoyer.",
  "Confirme que le profil {profile} du compte {account} a été nettoyé : sessions fermées et profil réinitialisé. Il redeviendra disponible et pourra être attribué immédiatement.",
  "Profil remis en stock et attribué à une commande payée",
  "Profil remis en stock",
  "Remise en stock impossible",
  "Annuler cette commande ? Le paiement reste enregistré et aucun remboursement SlickPay n’est lancé. Les profils Netflix attribués passeront « À nettoyer » dans le stock.",
  "Commande annulée. Profils Netflix à nettoyer : {count}.",
  "Remise en stock d’un profil Netflix nettoyé",
  "Ce profil a déjà été remis en stock.",
  "Ce profil n'attend pas de nettoyage.",
  "Un renouvellement payé utilise encore ce profil. Remise en stock impossible tant qu'il est actif.",
  "Confirme d'abord que le profil a été nettoyé.",
  "Impossible de remettre ce profil en stock pour le moment.",
  "Ce profil attend son nettoyage. Confirme le nettoyage pour le remettre en stock.",
  // Partner top-up blocked for an amount mismatch.
  "Bloqué, vérification en cours",
  "Le montant payé ne correspond pas à la recharge. Notre équipe la vérifie avant tout crédit.",
];

for (const message of requiredDynamicMessages) {
  assert.ok(TRANSLATIONS.en.has(message), `Missing dynamic English translation: ${message}`);
  assert.ok(TRANSLATIONS.ar.has(message), `Missing dynamic Arabic translation: ${message}`);
}

assert.equal((html.match(/data-language-menu/g) || []).length, 2, "Desktop and mobile language menus are required");
assert.equal((html.match(/data-language-option=/g) || []).length, 6, "Each language menu must expose the three supported languages");
assert.match(html, /data-filter="sécurité données"/, "FAQ filters must use language-independent values");

const frenchDateTime = formatLocalizedDate("2026-07-29T13:46:00Z", { dateStyle: "medium", timeStyle: "short" });
assert.doesNotMatch(frenchDateTime, /\b(?:AM|PM)\b/, "French dates must use a 24-hour time format");

// The main module and the admin chunk it loads on demand.
const canvasSource = ["../src/canvas.js", "../src/admin.js"].map(path => fs.readFileSync(new URL(path, import.meta.url), "utf8")).join("\n");
assert.match(html, /<label[^>]+for="admin-order-service">Filtrer par service<\/label>/, "Service filter must keep a translated label");
assert.match(html, /<label[^>]+for="admin-order-status">Filtrer par statut<\/label>/, "Status filter must keep a translated label");
assert.match(canvasSource, /adminPaymentStatusLabel\(order\.payment_status/, "Payment statuses must use localized labels");

const i18nSource = fs.readFileSync(new URL("../src/i18n.js", import.meta.url), "utf8");
assert.match(i18nSource, /initializeLanguageMenus\(\)/, "The custom language menus must be initialized");
assert.match(i18nSource, /aria-selected/, "The active language must be exposed to assistive technologies");
assert.match(i18nSource, /ArrowDown/, "The language menu must support keyboard navigation");

const canvasStyles = fs.readFileSync(new URL("../src/canvas.css", import.meta.url), "utf8");
assert.match(canvasStyles, /html\[dir="rtl"\] \.hero-grid article\.ml-4/, "Asymmetric hero cards must mirror in RTL");
assert.match(canvasStyles, /html\[dir="rtl"\] \.route-link \.fa-arrow-right/, "Directional action arrows must mirror in RTL");
assert.match(canvasStyles, /html\[dir="rtl"\] \[data-view="login"\] \.border-r/, "Login panel borders must mirror in RTL");
assert.match(canvasStyles, /html\[dir="rtl"\] #view-home article > \.absolute\.right-4/, "Home card badges must not overlap service logos in RTL");

console.log(`Trilingual coverage validated: ${TRANSLATIONS.en.size} phrases in French, English and Arabic.`);
