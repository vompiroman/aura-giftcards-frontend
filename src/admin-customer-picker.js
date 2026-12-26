import { t } from "./i18n.js";

export function customerLabel(customer) {
  return [customer.name, customer.email, customer.phone].filter(Boolean)
    .map(value => "\u2068" + value + "\u2069").join(" · ");
}

// Keep suggestions in memory only while this input is being used.
export function customerPicker(input, { apiRequest, isCurrent, choose }) {
  const list = document.createElement("div");
  list.id = input.id + "-suggestions";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", t("Comptes clients"));
  list.className = "absolute start-0 top-full z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-black/10 bg-white p-1 text-start text-sm font-normal shadow-xl";
  if (input.type === "search") list.classList.add("sm:w-80");
  list.hidden = true;
  const status = document.createElement("span");
  status.className = "sr-only";
  status.setAttribute("role", "status");
  input.after(list, status);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");
  let timer, revision = 0, active = -1, customers = [];

  function close() {
    clearTimeout(timer);
    revision++;
    active = -1;
    customers = [];
    list.replaceChildren();
    list.hidden = true;
    status.className = "sr-only";
    status.textContent = "";
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "false");
  }
  function note(message) {
    status.className = "mt-1 block text-xs font-normal text-black/65";
    status.textContent = t(message);
  }
  function select(index) {
    const customer = customers[index];
    close();
    if (customer && isCurrent()) choose(customer);
  }
  input.addEventListener("blur", close);
  input.addEventListener("input", event => {
    close();
    const prefix = input.value.trim();
    if (event.isComposing || prefix.length < 3 || /^ORD-/i.test(prefix)) return;
    if (/^[+0-9 .()/-]+$/.test(prefix) && !/^(?:(?:[+]|00)?213)?0?[567]\d{2,8}$/.test(prefix.replace(/[ .()/-]/g, ""))) return;
    const request = revision;
    const relevant = () => request === revision && document.activeElement === input &&
      input.value.trim() === prefix && isCurrent();
    timer = setTimeout(async () => {
      if (!relevant()) return;
      try {
        const result = await apiRequest("/admin/customer-suggestions", {
          method: "POST", body: JSON.stringify({ prefix }),
        });
        if (!relevant()) return;
        if (!result?.customers?.length) {
          note("Aucun compte proposé.");
          return;
        }
        customers = result.customers;
        customers.forEach((customer, index) => {
          const option = document.createElement("div");
          option.id = list.id + "-" + index;
          option.setAttribute("role", "option");
          option.setAttribute("aria-selected", "false");
          option.className = "cursor-pointer rounded-lg px-3 py-2 hover:bg-black/5 aria-selected:bg-black/10";
          const main = document.createElement("bdi");
          main.className = "block break-words font-bold";
          main.textContent = customer.name || customer.email;
          const details = document.createElement("span");
          details.className = "block break-all text-xs leading-5 text-black/70";
          details.textContent = customerLabel({ email: customer.name ? customer.email : "", phone: customer.phone });
          option.append(main, details);
          option.onmousedown = event => event.preventDefault();
          option.onclick = () => select(index);
          list.append(option);
        });
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
        status.textContent = t("Comptes clients") + " " + customers.length;
      } catch {
        // Keep manual entry available if the directory cannot be reached.
        if (relevant()) note("Suggestions indisponibles.");
      }
    }, 220);
  });
  input.addEventListener("keydown", event => {
    if (list.hidden || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter" && active !== -1) {
      event.preventDefault();
      select(active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      list.children[active]?.setAttribute("aria-selected", "false");
      const n = customers.length;
      active = event.key === "ArrowDown" ? (active + 1) % n : (active <= 0 ? n : active) - 1;
      const option = list.children[active];
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") close();
  });
  return close;
}
