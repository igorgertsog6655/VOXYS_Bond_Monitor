(function (root) {
  const tr = (ru, en) => root.VoxysI18n?.t(ru, en) ?? ru;
  const bondLabel = (alias) => window.VoxysI18n?.bondLabel(alias) ?? alias;
  const locale = () => root.VoxysI18n?.locale || "ru-RU";
  const issues = [
    ["МКАОВокс01", "#276b51"], ["МКАОВокс02", "#d1a029"],
    ["МКАОВокс03", "#8b626e"], ["Воксис-01", "#468b9b"],
    ["Воксис-02", "#8b9a52"], ["Воксис-03", "#cc7054"],
    ["Воксис-04", "#6579a4"]
  ];
  const offers = [
    { alias: "Воксис-01", date: "2026-12-15", source: "https://fs.moex.com/f/21240/uvedomlenie-25.pdf" },
    { alias: "Воксис-03", date: "2026-12-19", source: "https://fs.moex.com/f/22333/uvedomlenie-27.pdf" },
    { alias: "Воксис-03", date: "2027-12-14", source: "https://fs.moex.com/f/22333/uvedomlenie-27.pdf" }
  ];
  const offerId = (offer) => `${offer.alias}:${offer.date}`;
  const million = 1000000;
  const money = new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const whole = new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 });

  function rows(block) {
    if (!Array.isArray(block?.columns) || !Array.isArray(block?.data)) return [];
    return block.data.map((values) => Object.fromEntries(block.columns.map((key, i) => [key.toUpperCase(), values[i]])));
  }

  function finite(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function normalizeSchedule(json) {
    return {
      coupons: rows(json.coupons).map((row) => ({
        date: row.COUPONDATE, value: finite(row.VALUE), rate: finite(row.VALUEPRC),
        number: finite(row.COUPONNUMBER)
      })).filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date || "")),
      amortizations: rows(json.amortizations).map((row) => ({
        date: row.AMORTDATE, value: finite(row.VALUE)
      })).filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date || "") && row.value !== null)
    };
  }

  function monthKey(date) { return date.slice(0, 7); }
  function daysBetween(start, end) {
    return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000);
  }

  function buildPaymentSeries(quotes, schedules, choices, reportDate, keyRate) {
    const payments = new Map();
    const warnings = [];
    let latestMaturity = reportDate;
    let estimated = false;
    for (const [alias] of issues) {
      const quote = quotes.find((item) => item.alias === alias);
      if (!quote || !quote.maturityDate || quote.maturityDate <= reportDate) continue;
      const count = finite(quote.placedSize);
      const currentFace = finite(quote.faceValue);
      if (!count || !currentFace) continue;
      if (quote.maturityDate > latestMaturity) latestMaturity = quote.maturityDate;
      const schedule = schedules[quote.secid];
      if (!schedule) { warnings.push(alias); continue; }

      const couponRows = [...schedule.coupons].sort((a, b) => a.date.localeCompare(b.date));
      const amortRows = [...schedule.amortizations].sort((a, b) => a.date.localeCompare(b.date));
      const initialFace = finite(quote.initialFaceValue);
      let remaining = initialFace === null ? currentFace : Math.max(0, initialFace - amortRows
        .filter((row) => row.date <= reportDate).reduce((sum, row) => sum + row.value, 0));
      if (!remaining) continue;
      const selectedOffer = offers.find((item) => item.alias === alias && choices[offerId(item)]
        && item.date > reportDate && item.date < quote.maturityDate);
      const endDate = selectedOffer?.date || quote.maturityDate;

      function add(date, kind, perBond, type = kind, couponNumber = null) {
        if (!perBond || date > endDate || (kind === "coupon"
          ? date < `${monthKey(reportDate)}-01` : date <= reportDate)) return;
        const key = monthKey(date);
        if (!payments.has(key)) payments.set(key, []);
        payments.get(key).push({ alias, kind, type, date, couponNumber, amount: perBond * count / million });
      }

      const eventDates = [...new Set([
        ...couponRows.map((row) => row.date), ...amortRows.map((row) => row.date), endDate
      ])].filter((date) => date >= `${monthKey(reportDate)}-01` && date <= endDate).sort();
      for (const date of eventDates) {
        for (const coupon of couponRows.filter((row) => row.date === date)) {
          let value = coupon.value;
          if (value === null || value === 0) {
            const index = couponRows.indexOf(coupon);
            const previous = couponRows[index - 1]?.date;
            const period = previous ? daysBetween(previous, date) : finite(quote.couponPeriod) || 30;
            const rate = quote.secid === "RU000A10AC67"
              ? (keyRate === null ? null : keyRate + 7)
              : coupon.rate ?? finite(quote.couponPercent);
            if (rate !== null && period > 0 && period < 370) {
              // Past coupons use the nominal before that payment, not today's amortized balance.
              const couponFace = date <= reportDate
                ? initialFace !== null
                  ? Math.max(0, initialFace - amortRows.filter((row) => row.date < date).reduce((sum, row) => sum + row.value, 0))
                  : currentFace + amortRows.filter((row) => row.date >= date && row.date <= reportDate).reduce((sum, row) => sum + row.value, 0)
                : remaining;
              value = Math.round(couponFace * rate * period / 365) / 100;
              estimated = true;
            } else {
              warnings.push(alias);
            }
          }
          if (value !== null) add(date, "coupon", value, "coupon", coupon.number ?? couponRows.indexOf(coupon) + 1);
        }
        for (const amort of amortRows.filter((row) => row.date === date && date > reportDate && date !== selectedOffer?.date)) {
          const principal = Math.min(remaining, amort.value);
          add(date, "principal", principal, "amortization");
          remaining -= principal;
        }
        if (date === endDate && remaining > 0) {
          add(date, "principal", remaining, selectedOffer ? "offer" : "maturity");
          remaining = 0;
        }
      }
    }

    const months = [];
    let cursor = monthKey(reportDate);
    const last = monthKey(latestMaturity);
    while (cursor <= last && months.length < 120) {
      months.push({ key: cursor, segments: payments.get(cursor) || [] });
      const [year, month] = cursor.split("-").map(Number);
      cursor = `${year + (month === 12 ? 1 : 0)}-${String(month === 12 ? 1 : month + 1).padStart(2, "0")}`;
    }
    return { months, warnings: [...new Set(warnings)], estimated };
  }

  function isRussianDayOff(iso) {
    // Government resolutions 1466 (2026) and 1187 (2027).
    const extraDaysOff = new Set(["2026-01-09", "2026-12-31", "2027-02-22", "2027-11-05", "2027-12-31"]);
    if (iso === "2027-02-20") return false;
    const date = new Date(`${iso}T00:00:00Z`);
    const weekday = date.getUTCDay();
    const holiday = iso.slice(5);
    if (weekday === 0 || weekday === 6 || extraDaysOff.has(iso)) return true;
    if (/^01-0[1-8]$/.test(holiday)) return true;
    const fixedHolidays = ["02-23", "03-08", "05-01", "05-09", "06-12", "11-04"];
    if (fixedHolidays.includes(holiday)) return true;
    return fixedHolidays.some((day) => {
      const original = new Date(`${iso.slice(0, 4)}-${day}T00:00:00Z`);
      const originalWeekday = original.getUTCDay();
      if (originalWeekday !== 0 && originalWeekday !== 6) return false;
      original.setUTCDate(original.getUTCDate() + (originalWeekday === 6 ? 2 : 1));
      return original.toISOString().slice(0, 10) === iso;
    });
  }

  function buildCalendarMonths(series, reportDate, minimumDays = 75) {
    const end = new Date(`${reportDate}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + minimumDays);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    const lastDay = `${end.getUTCFullYear()}-${String(end.getUTCMonth() + 1).padStart(2, "0")}-${String(end.getUTCDate()).padStart(2, "0")}`;
    const payments = new Map();
    for (const segment of series.months.flatMap((month) => month.segments)) {
      if (segment.date <= reportDate || segment.date > lastDay) continue;
      if (!payments.has(segment.date)) payments.set(segment.date, []);
      payments.get(segment.date).push(segment);
    }
    const months = [];
    let cursor = monthKey(reportDate);
    while (cursor <= monthKey(lastDay)) {
      const [year, month] = cursor.split("-").map(Number);
      const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
      const days = Array.from({ length }, (_, index) => {
        const date = `${cursor}-${String(index + 1).padStart(2, "0")}`;
        return { date, day: index + 1, dayOff: isRussianDayOff(date), inRange: date >= reportDate && date <= lastDay, payments: payments.get(date) || [] };
      });
      months.push({ key: cursor, firstWeekday, days });
      cursor = `${year + (month === 12 ? 1 : 0)}-${String(month === 12 ? 1 : month + 1).padStart(2, "0")}`;
    }
    return { months, endDate: lastDay };
  }

  function renderCalendar(calendar) {
    const typeNames = { coupon: tr("Купон", "Coupon"), amortization: tr("Амортизация", "Amortization"), offer: tr("Оферта", "Offer"), maturity: tr("Погашение", "Redemption") };
    const weekdays = root.VoxysI18n?.language === "en" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
    return calendar.months.map((month) => {
      const [year, number] = month.key.split("-").map(Number);
      const title = new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, number - 1, 1)));
      const displayTitle = title[0].toUpperCase() + title.slice(1);
      const blanks = Array.from({ length: month.firstWeekday }, () => '<span class="payment-calendar-blank" aria-hidden="true"></span>').join("");
      const trailingCount = (7 - (month.firstWeekday + month.days.length) % 7) % 7;
      const trailingBlanks = Array.from({ length: trailingCount }, () => '<span class="payment-calendar-blank" aria-hidden="true"></span>').join("");
      const days = month.days.map((day) => {
        const entries = day.payments.map((item) => {
          const color = issues.find(([alias]) => alias === item.alias)?.[1] || "#777";
          const amount = item.amount >= 1 ? `${money.format(item.amount)} ${tr("млн ₽", "m RUR")}` : `${whole.format(item.amount * 1000)} ${tr("тыс. ₽", "k RUR")}`;
          const paymentName = typeNames[item.type] + (item.type === "coupon" && item.couponNumber ? ` ${tr("№", "No.")} ${item.couponNumber}` : "");
          return `<div class="payment-calendar-entry" style="--issue-color:${color}" title="${bondLabel(item.alias)} · ${paymentName} · ${whole.format(item.amount * million)} ${tr("₽", "RUR")}"><span class="payment-calendar-amount">${amount}</span><span class="payment-calendar-detail">${paymentName} · ${bondLabel(item.alias)}</span></div>`;
        }).join("");
        return `<div class="payment-calendar-day${day.inRange ? "" : " is-outside"}${entries ? " has-payment" : ""}${day.dayOff ? " is-day-off" : ""}" aria-label="${day.date}${day.dayOff ? tr(" · Выходной или праздничный день", " · Weekend or public holiday") : ""}"><span class="payment-calendar-date">${day.day}</span>${entries}</div>`;
      }).join("");
      return `<section class="payment-calendar-month" aria-label="${displayTitle}"><h4>${displayTitle}</h4><div class="payment-calendar-grid">${weekdays.map((day) => `<span class="payment-calendar-weekday">${day}</span>`).join("")}${blanks}${days}${trailingBlanks}</div></section>`;
    }).join("");
  }

  function niceStep(maximum) {
    const raw = Math.max(1, maximum / 5);
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 5, 10].map((factor) => factor * magnitude).find((step) => step >= raw);
  }

  function renderSvg(series, logarithmic, hideSnow = false) {
    const months = series.months;
    const width = Math.max(920, 88 + months.length * 48);
    const height = 350;
    const top = 42, bottom = 34, left = 57, right = 18;
    const plotHeight = height - top - bottom;
    const totals = months.map((month) => month.segments.reduce((sum, item) => sum + item.amount, 0));
    const maximum = Math.max(1, ...totals);
    const step = niceStep(maximum);
    const ceiling = Math.ceil(maximum / step) * step;
    const transform = logarithmic ? (value) => Math.log10(value + 1) : (value) => value;
    const y = (value) => top + plotHeight * (1 - transform(value) / transform(ceiling));
    const ticks = logarithmic
      ? [0, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].filter((value) => value <= ceiling)
      : Array.from({ length: Math.round(ceiling / step) + 1 }, (_, i) => i * step);
    const grid = ticks.map((value) => `<g class="cashflow-grid"><line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}"/><text x="${left - 9}" y="${y(value) + 4}" text-anchor="end">${money.format(value)}</text></g>`).join("");
    const yearDividers = months.map((month, index) => {
      if (!index || month.key.slice(0, 4) === months[index - 1].key.slice(0, 4)) return "";
      const x = left + 1 + index * 48;
      return `<line class="cashflow-year-divider" x1="${x}" x2="${x}" y1="${top}" y2="${height - bottom}"/>`;
    }).join("");
    const barWidth = 28;
    const bars = months.map((month, index) => {
      const center = left + 25 + index * 48;
      let cumulative = 0;
      const parts = month.segments.map((item) => {
        const from = cumulative;
        cumulative += item.amount;
        const barHeight = Math.max(0, y(from) - y(cumulative));
        if (!barHeight) return "";
        const color = issues.find(([alias]) => alias === item.alias)?.[1] || "#777";
        const label = `${bondLabel(item.alias)} · ${item.kind === "coupon" ? tr("купон", "coupon") : tr("номинал", "principal")} · ${item.date} · ${money.format(item.amount)} ${tr("млн ₽", "m RUR")}`;
        return `<g><rect x="${center - barWidth / 2}" y="${y(cumulative)}" width="${barWidth}" height="${barHeight}" fill="${color}"/><rect x="${center - barWidth / 2}" y="${y(cumulative)}" width="${barWidth}" height="${barHeight}" fill="${item.kind === "coupon" ? "url(#couponHatch)" : "transparent"}"/><title>${label}</title></g>`;
      }).join("");
      const snow = cumulative > 0 ? `<g class="cashflow-snow-cap" aria-hidden="true" pointer-events="none" transform="translate(${center} ${y(cumulative)})"><path d="M-16 0 Q-18-4-12-6 Q-7-10-2-7 Q3-10 8-6 Q16-7 17-1 Q18 3 13 2 Q9 0 5 2 Q1 4-3 1 Q-8 4-11 1 Q-16 4-16 0Z" fill="#f8fcff" stroke="#c9dfed" stroke-width="0.8"/><path d="M-13-3 Q-7-7-2-4 Q3-7 8-3 Q12-4 14-2" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"/></g>` : "";
      const label = cumulative > 0 ? `<text class="cashflow-total" x="${center}" y="${Math.max(19, y(cumulative) - 15)}" text-anchor="middle">${money.format(cumulative)}</text>` : "";
      const monthLabel = `<text class="cashflow-month" x="${center}" y="${height - 9}" text-anchor="middle">${month.key.slice(5)}/${month.key.slice(2, 4)}</text>`;
      return `${parts}${hideSnow ? "" : snow}${label}${monthLabel}`;
    }).join("");
    return `<svg class="cashflow-svg" role="img" aria-label="${tr("Помесячные выплаты по выпускам Воксис, млн рублей", "Monthly bond payments, millions of rubles")}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><defs><pattern id="couponHatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="white" stroke-opacity=".75" stroke-width="2"/></pattern></defs><text class="cashflow-axis-title" x="${left}" y="18">${tr("млн ₽", "m RUR")}</text>${grid}${yearDividers}${bars}</svg>`;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { offers, isRussianDayOff, normalizeSchedule, buildPaymentSeries, buildCalendarMonths, renderCalendar, renderSvg };
  }
  if (typeof document === "undefined") return;

  const chart = document.querySelector("#cashflowChart");
  const status = document.querySelector("#cashflowStatus");
  const offerControls = document.querySelector("#cashflowOffers");
  const legend = document.querySelector("#cashflowLegend");
  const logToggle = document.querySelector("#cashflowLogToggle");
  const snowToggle = document.querySelector("#cashflowHideSnow");
  if (snowToggle) snowToggle.checked = false;
  root.addEventListener("pageshow", () => {
    if (snowToggle) snowToggle.checked = false;
    render();
  });
  const calendar = document.querySelector("#paymentCalendar");
  const calendarRange = document.querySelector("#paymentCalendarRange");
  if (!chart || !status || !offerControls || !legend || !logToggle || !calendar || !calendarRange) return;
  const schedules = {};
  const requests = new Map();
  const failedAt = new Map();
  const choices = {};
  const hiddenIssues = new Set();
  let context = { quotes: [], date: "", keyRate: null };
  try { Object.assign(choices, JSON.parse(localStorage.getItem("voxys-monitor:offer-choices") || "{}")); } catch (_) {}
  for (const offer of offers) {
    if (choices[offer.alias] && choices[offerId(offer)] === undefined) {
      choices[offerId(offer)] = true;
      delete choices[offer.alias];
    }
  }

  function displayDate(iso) {
    const [year, month, day] = iso.split("-");
    return root.VoxysI18n?.language === "en" ? `${day}/${month}/${year}` : `${day}.${month}.${year}`;
  }

  function render() {
    const { quotes, date, keyRate } = context;
    if (!date) return;
    const activeOffers = offers.filter((offer) => {
      const quote = quotes.find((item) => item.alias === offer.alias);
      return quote?.placedSize && offer.date > date && offer.date < quote.maturityDate;
    });
    offerControls.innerHTML = activeOffers.map((offer) => `<label class="cashflow-offer"><input type="checkbox" data-offer="${offerId(offer)}" ${choices[offerId(offer)] ? "checked" : ""}><span>${bondLabel(offer.alias)} · ${displayDate(offer.date)}</span><a href="${offer.source}" target="_blank" rel="noopener noreferrer" title="${tr("Условия оферты", "Offer terms")}" aria-label="${tr("Условия оферты", "Offer terms")} ${bondLabel(offer.alias)}"><i data-lucide="external-link" aria-hidden="true"></i></a></label>`).join("");
    legend.innerHTML = issues.filter(([alias]) => quotes.some((item) => item.alias === alias && item.placedSize))
      .map(([alias, color]) => `<label class="cashflow-legend-item"><input type="checkbox" data-issue="${alias}" ${hiddenIssues.has(alias) ? "" : "checked"} style="accent-color:${color}"><span class="cashflow-swatch" style="--issue-color:${color}"></span>${bondLabel(alias)}</label>`).join("");
    const series = buildPaymentSeries(quotes, schedules, choices, date, keyRate);
    if (context.onRedemptions) {
      const redemptions = {};
      for (const quote of quotes) {
        const selected = activeOffers.find((offer) => offer.alias === quote.alias && choices[offerId(offer)]);
        const first = series.months.flatMap((month) => month.segments)
          .filter((payment) => payment.alias === quote.alias && payment.kind === "principal" && payment.amount > 0)
          .sort((a, b) => a.date.localeCompare(b.date))[0];
        redemptions[quote.alias] = selected
          ? { date: selected.date, type: tr("О", "O") }
          : first ? { date: first.date, type: tr("П", "R") } : null;
      }
      context.onRedemptions(redemptions);
    }
    const chartSeries = {
      ...series,
      months: series.months.map((month) => ({
        ...month, segments: month.segments.filter((item) => !hiddenIssues.has(item.alias))
      }))
    };
    const hasPayments = chartSeries.months.some((month) => month.segments.length);
    const allHidden = issues.filter(([alias]) => quotes.some((item) => item.alias === alias && item.placedSize))
      .every(([alias]) => hiddenIssues.has(alias));
    chart.innerHTML = hasPayments ? renderSvg(chartSeries, logToggle.checked, snowToggle?.checked || false)
      : `<p class="cashflow-empty">${allHidden ? tr("Не выбраны выпуски.", "No bonds selected.") : tr("Нет подтверждённого календаря выплат для выбранных выпусков.", "No confirmed payment schedule for the selected bonds.")}</p>`;
    const calendarData = buildCalendarMonths(series, date);
    calendar.innerHTML = renderCalendar(calendarData);
    calendarRange.textContent = `${displayDate(date)} — ${displayDate(calendarData.endDate)}`;
    const missing = series.warnings.length ? tr(`Не хватает данных: ${series.warnings.join(", ")}. `, `Missing data for: ${series.warnings.join(", ")}. `) : "";
    const estimate = series.estimated ? tr("Необъявленные купоны оценены по ставке на дату отчёта. ", "Unannounced coupons are estimated using the report-date rate. ") : "";
    status.textContent = `${requests.size ? tr("Загружаю календари MOEX. ", "Loading MOEX schedules. ") : ""}${missing}${estimate}${tr("Объём в обращении взят из текущих данных MOEX.", "Outstanding amounts use the latest MOEX data.")}`;
    if (root.lucide) root.lucide.createIcons();
  }

  function loadSchedule(quote) {
    if (!quote.secid || requests.has(quote.secid) || Date.now() - (failedAt.get(quote.secid) || 0) < 10 * 60 * 1000) return;
    const key = `voxys-monitor:cashflow:${quote.secid}`;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch (_) {}
    if (saved?.data) schedules[quote.secid] = saved.data;
    if (saved?.savedAt && Date.now() - saved.savedAt < 60 * 60 * 1000) return;
    const url = `https://iss.moex.com/iss/statistics/engines/stock/markets/bonds/bondization/${encodeURIComponent(quote.secid)}.json?iss.meta=off&iss.only=coupons,amortizations&limit=100`;
    const signal = AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined;
    const request = fetch(url, { signal }).then((response) => {
      if (!response.ok) throw new Error(`MOEX ${response.status}`);
      return response.json();
    }).then((json) => {
      const data = normalizeSchedule(json);
      if (!data.coupons.length && !data.amortizations.length) throw new Error("Пустой календарь");
      schedules[quote.secid] = data;
      try { localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data })); } catch (_) {}
    }).catch(() => { failedAt.set(quote.secid, Date.now()); }).finally(() => { requests.delete(quote.secid); render(); });
    requests.set(quote.secid, request);
  }

  offerControls.addEventListener("change", (event) => {
    const id = event.target.dataset?.offer;
    if (!id) return;
    const alias = id.split(":")[0];
    if (event.target.checked) {
      for (const offer of offers.filter((item) => item.alias === alias)) choices[offerId(offer)] = false;
    }
    choices[id] = event.target.checked;
    try { localStorage.setItem("voxys-monitor:offer-choices", JSON.stringify(choices)); } catch (_) {}
    render();
  });
  logToggle.addEventListener("change", render);
  legend.addEventListener("change", (event) => {
    const alias = event.target.dataset?.issue;
    if (!issues.some(([name]) => name === alias)) return;
    if (event.target.checked) hiddenIssues.delete(alias);
    else hiddenIssues.add(alias);
    render();
  });
  snowToggle?.addEventListener("change", render);
  root.VoxysCashflow = {
    update(quotes, date, keyRate, onRedemptions) {
      context = { quotes, date, keyRate, onRedemptions };
      for (const quote of quotes) {
        if (quote.placedSize && quote.maturityDate && quote.maturityDate > date) loadSchedule(quote);
      }
      render();
    }
  };
})(typeof window === "undefined" ? globalThis : window);
