(function () {
  const tr = (ru, en) => window.VoxysI18n?.t(ru, en) ?? ru;
  const workflow = "https://api.github.com/repos/igorgertsog6655/VOXYS_Bond_Monitor/actions/workflows/update-shared-cache.yml";
  const key = "voxys-monitor:github-actions-token";
  const button = document.querySelector("#refreshServerCache");
  const dialog = document.querySelector("#serverCacheDialog");
  const field = document.querySelector("#serverCacheToken");
  const result = document.querySelector("#serverCacheResult");
  let token = "";
  try { token = localStorage.getItem(key) || ""; } catch (_) {}
  document.querySelector("#statusText").parentElement.appendChild(result);

  function show(message) {
    result.hidden = false;
    result.textContent = message;
  }

  async function run() {
    button.disabled = true;
    show(tr("Отправляю команду на GitHub…", "Sending request to GitHub…"));
    try {
      const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
      const queue = await fetch(`${workflow}/runs?status=queued&per_page=1`, { headers });
      if (queue.ok && (await queue.json()).total_count > 0) {
        show(tr("Сбор уже в очереди GitHub.", "A workflow run is already queued."));
        return;
      }
      const active = await fetch(`${workflow}/runs?status=in_progress&per_page=1`, { headers });
      if (active.ok && (await active.json()).total_count > 0) {
        show(tr("Сбор уже выполняется.", "A workflow run is already in progress."));
        return;
      }
      const response = await fetch(`${workflow}/dispatches`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main" })
      });
      if (response.ok) {
        show(tr("GitHub принял команду. Данные появятся после завершения сбора и публикации.", "GitHub accepted the request. Data will appear after collection and deployment."));
      } else {
        show(tr(`GitHub: HTTP ${response.status}. Проверьте ключ и разрешение Actions: Read and write. Для замены ключа нажмите кнопку с Shift.`, `GitHub: HTTP ${response.status}. Check the token and its Actions write permission. Shift-click to replace it.`));
      }
    } catch (_) {
      show(tr("Нет связи с GitHub. Проверьте интернет и повторите.", "Could not reach GitHub. Check your connection and try again."));
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener("click", (event) => {
    if (!window.isSecureContext) return show(tr("Откройте монитор по HTTPS.", "Open the monitor over HTTPS."));
    if (token && !event.shiftKey) return run();
    dialog.returnValue = "";
    dialog.showModal();
  });
  dialog.addEventListener("close", () => {
    const entered = field.value.trim();
    field.value = "";
    if (dialog.returnValue === "forget") {
      token = "";
      try { localStorage.removeItem(key); } catch (_) {}
      show(tr("Ключ удалён.", "Token removed."));
    } else if (dialog.returnValue === "run" && entered) {
      token = entered;
      try { localStorage.setItem(key, token); } catch (_) {}
      run();
    }
  });
})();
