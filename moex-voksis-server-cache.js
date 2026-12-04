(function () {
  const tr = (ru, en) => window.VoxysI18n?.t(ru, en) ?? ru;
  const workflow = "https://api.github.com/repos/igorgertsog6655/VOXYS_Bond_Monitor/actions/workflows/update-shared-cache.yml";
  const key = "voxys-monitor:github-actions-token";
  const button = document.querySelector("#refreshServerCache");
  const dialog = document.querySelector("#serverCacheDialog");
  const field = document.querySelector("#serverCacheToken");
  const keyError = document.querySelector("#serverCacheKeyError");
  const result = document.querySelector("#serverCacheResult");
  let token = "";
  try { token = localStorage.getItem(key) || ""; } catch (_) {}
  document.querySelector("#statusText").parentElement.appendChild(result);

  function show(message) {
    result.hidden = false;
    result.textContent = message;
  }

  function openKeyDialog(message = "") {
    keyError.textContent = message;
    keyError.hidden = !message;
    dialog.returnValue = "";
    dialog.showModal();
  }

  function handleRejectedKey(response) {
    const invalid = response.status === 401;
    const denied = response.status === 403 && response.headers.get("X-RateLimit-Remaining") !== "0"
      && !response.headers.get("Retry-After");
    if (!invalid && !denied) return false;
    if (invalid) {
      token = "";
      try { localStorage.removeItem(key); } catch (_) {}
    }
    const message = invalid
      ? tr("GitHub не принял ключ. Введите новый.", "GitHub rejected the token. Enter a new one.")
      : tr("GitHub отказал в доступе. Проверьте право Actions: Read and write или введите другой ключ.", "GitHub denied access. Check Actions: Read and write or enter a different token.");
    show(message);
    openKeyDialog(message);
    return true;
  }

  async function run() {
    button.disabled = true;
    show(tr("Отправляю команду на GitHub…", "Sending request to GitHub…"));
    try {
      const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
      const queue = await fetch(`${workflow}/runs?status=queued&per_page=1`, { headers });
      if (handleRejectedKey(queue)) return;
      if (queue.ok && (await queue.json()).total_count > 0) {
        show(tr("Сбор уже в очереди GitHub.", "A workflow run is already queued."));
        return;
      }
      const active = await fetch(`${workflow}/runs?status=in_progress&per_page=1`, { headers });
      if (handleRejectedKey(active)) return;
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
      } else if (!handleRejectedKey(response)) {
        show(tr(`GitHub: HTTP ${response.status}. Не удалось запустить сбор.`, `GitHub: HTTP ${response.status}. Could not start the workflow.`));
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
    openKeyDialog();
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
