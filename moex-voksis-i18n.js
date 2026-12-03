(function () {
  const storageKey = "voxys-monitor:language";
  let language = "ru";
  let restoredState = null;
  try {
    language = localStorage.getItem(storageKey) === "en" ? "en" : "ru";
    restoredState = JSON.parse(sessionStorage.getItem("voxys-monitor:language-state") || "null");
    sessionStorage.removeItem("voxys-monitor:language-state");
  } catch (_) {}
  const t = (ru, en) => language === "en" ? en : ru;

  document.documentElement.lang = language;
  document.querySelectorAll("[data-en]").forEach((element) => {
    if (language === "en") element.textContent = element.dataset.en;
  });
  document.querySelectorAll("[data-en-title]").forEach((element) => {
    if (language === "en") element.title = element.dataset.enTitle;
  });
  document.querySelectorAll("[data-en-aria]").forEach((element) => {
    if (language === "en") element.setAttribute("aria-label", element.dataset.enAria);
  });

  if (restoredState) {
    for (const [id, value] of Object.entries(restoredState.controls || {})) {
      const element = document.getElementById(id);
      if (element) element.type === "checkbox" ? element.checked = value : element.value = value;
    }
    if (restoredState.issuer) {
      document.querySelectorAll(".issuer-tabs [data-issuer]").forEach((tab) => {
        tab.setAttribute("aria-selected", String(tab.dataset.issuer === restoredState.issuer));
      });
    }
  }

  const toggle = document.querySelector("#languageToggle");
  if (toggle) {
    toggle.checked = language === "en";
    toggle.addEventListener("change", () => {
      const controls = {};
      for (const id of ["reportDateInput", "historyPeriodSelect", "intervalSelect", "historyPriceToggle", "historyYieldToggle", "historyHlocToggle", "cashflowLogToggle"]) {
        const element = document.getElementById(id);
        if (element) controls[id] = element.type === "checkbox" ? element.checked : element.value;
      }
      const issuer = document.querySelector('.issuer-tabs [role="tab"][aria-selected="true"]')?.dataset.issuer;
      try {
        localStorage.setItem(storageKey, toggle.checked ? "en" : "ru");
        sessionStorage.setItem("voxys-monitor:language-state", JSON.stringify({ controls, issuer }));
      } catch (_) {}
      window.location.reload();
    });
  }

  const bondLabel = (alias) => language === "en"
    ? alias.replace(/^МКАОВокс/, "MKAOVoks").replace(/^Воксис-/, "Voxys-")
    : alias;
  window.VoxysI18n = { language, t, bondLabel, locale: language === "en" ? "en-GB" : "ru-RU", restoredState };
})();
