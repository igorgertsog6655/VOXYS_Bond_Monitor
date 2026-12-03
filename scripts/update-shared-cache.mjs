import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

// MOEX documents ISS as an HTTP API; its HTTPS certificate chain is rejected by hosted runners.
const api = "http://iss.moex.com/iss";
const aliases = ["МКАОВокс01", "МКАОВокс02", "МКАОВокс03", "Воксис-01", "Воксис-02", "Воксис-03", "Воксис-04"];
const secids = ["RU000A10DCE0", "RU000A10E9Z7", "RU000A10GFW8", "RU000A10AC67", "RU000A10B222", "RU000A10BW39", "RU000A10C8K3"];
const floating = new Set(["RU000A10AC67"]);
const outPath = resolve("data/shared-cache.json");
const today = new Date().toISOString().slice(0, 10);
const historyStart = new Date(Date.now() - 1095 * 86400000).toISOString().slice(0, 10);
const saved = await readFile(outPath, "utf8").then(JSON.parse).catch(() => null);
let active = 0;
const waiters = [];

function finite(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function rows(block) {
  if (!Array.isArray(block?.columns) || !Array.isArray(block?.data)) return [];
  return block.data.map((values) => Object.fromEntries(block.columns.map((key, index) => [String(key).toUpperCase(), values[index]])));
}

function pick(row, fields) {
  for (const field of fields) if (row?.[field] !== null && row?.[field] !== undefined && row[field] !== "") return row[field];
  return null;
}

async function request(url) {
  if (active >= 5) await new Promise((resolveWait) => waiters.push(resolveWait));
  active++;
  try {
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { "User-Agent": "VOXYS-Bond-Monitor/1.0" } });
        if (response.ok) return await response.json();
        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable || attempt === 4) throw new Error(`HTTP ${response.status}: ${url}`);
        const retryAfter = Number(response.headers.get("retry-after"));
        const delay = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 30000)
          : 1000 * (2 ** (attempt - 1));
        console.warn(`MOEX returned ${response.status}; retry ${attempt}/4 in ${Math.round(delay / 1000)}s.`);
        await new Promise((resolveWait) => setTimeout(resolveWait, delay));
      } catch (error) {
        if (attempt === 4 || /^HTTP 4\d\d:/.test(error.message)) throw error;
        const delay = 1000 * (2 ** (attempt - 1));
        const cause = error.cause?.message ? ` (${error.cause.message})` : "";
        console.warn(`Request failed; retry ${attempt}/4 in ${Math.round(delay / 1000)}s: ${error.message}${cause}`);
        await new Promise((resolveWait) => setTimeout(resolveWait, delay));
      }
    }
    throw new Error(`MOEX request failed: ${url}`);
  } finally {
    active--;
    waiters.shift()?.();
  }
}

async function pagedRows(url, blockName) {
  const first = await request(`${url}&start=0`);
  const result = rows(first[blockName]);
  const cursor = rows(first[`${blockName}.cursor`])[0];
  const total = Number(cursor?.TOTAL) || result.length;
  const pageSize = Number(cursor?.PAGESIZE) || result.length;
  const starts = [];
  for (let start = pageSize; start < total; start += pageSize) starts.push(start);
  for (let offset = 0; offset < starts.length; offset += 5) {
    const pages = await Promise.all(starts.slice(offset, offset + 5).map((start) => request(`${url}&start=${start}`)));
    for (const page of pages) result.push(...rows(page[blockName]));
  }
  return result;
}

function quoteFrom(info, market, alias, secid) {
  const marketRow = market.find((row) => row.LAST || row.BID || row.OFFER || row.LCURRENTPRICE) || market[0] || {};
  const issue = info.find((row) => row.BOARDID === marketRow.BOARDID) || info[0] || {};
  const count = finite(pick(issue, ["ISSUESIZE", "ISSUESIZEPLACED"]));
  const placed = finite(issue.ISSUESIZEPLACED);
  const face = finite(pick(issue, ["FACEVALUE", "INITIALFACEVALUE"]));
  const initialFace = finite(pick(issue, ["INITIALFACEVALUE", "FACEVALUE"]));
  const coupon = finite(pick(issue, ["COUPONVALUE", "NEXTCOUPONVALUE"]));
  const currentPrice = pick(marketRow, ["LAST", "LCURRENTPRICE", "MARKETPRICE", "WAPRICE", "LEGALCLOSEPRICE", "PREVPRICE"]);
  return {
    alias, secid, shortname: pick(issue, ["SHORTNAME", "SECNAME"]) || alias,
    board: marketRow.BOARDID || issue.BOARDID || "",
    intradayHloc: Number(marketRow.NUMTRADES) > 0 ? {
      date: String(marketRow.SYSTIME || "").slice(0, 10),
      open: finite(marketRow.OPEN), high: finite(marketRow.HIGH), low: finite(marketRow.LOW),
      active: marketRow.TRADINGSTATUS !== "N"
    } : null,
    last: finite(currentPrice), change: finite(pick(marketRow, ["LASTCHANGEPRCNT", "CHANGE"])),
    bid: finite(pick(marketRow, ["BID", "BUYBACKPRICE"])), ask: finite(pick(marketRow, ["OFFER", "SELLBACKPRICE"])),
    yieldValue: finite(pick(marketRow, ["YIELD"])), initialCouponRate: floating.has(secid) ? null : finite(issue.COUPONPERCENT),
    couponType: floating.has(secid) ? "Floater" : "Fixed",
    trades: finite(pick(marketRow, ["NUMTRADES", "TRADINGSESSION"])),
    value: finite(pick(marketRow, ["VALTODAY", "VALUE", "VOLTODAY"])),
    issueDate: pick(issue, ["ISSUEDATE"]), emissionAmount: count && initialFace ? count * initialFace : null,
    nextCouponDate: pick(issue, ["NEXTCOUPON", "COUPONDATE", "NEXTCOUPONDATE"]),
    nextCouponValue: coupon, nextCouponTotal: coupon !== null && placed !== null ? coupon * placed : null,
    maturityDate: pick(issue, ["MATDATE", "MATURITYDATE"]), optionDate: null,
    couponPercent: finite(issue.COUPONPERCENT), issueSize: count, placedSize: placed,
    placedPercent: count && placed !== null ? placed / count * 100 : null,
    faceValue: face, initialFaceValue: initialFace, couponPeriod: finite(issue.COUPONPERIOD),
    issueAmount: count !== null && face !== null ? count * face : null
  };
}

function historyPoint(row) {
  const board = String(row.BOARDID || "").toUpperCase();
  const turnover = finite(row.VALUE);
  return {
    date: row.TRADEDATE,
    open: finite(row.OPEN), high: finite(row.HIGH), low: finite(row.LOW), hlocClose: finite(row.CLOSE),
    close: finite(pick(row, ["CLOSE", "LEGALCLOSEPRICE", "WAPRICE", "MARKETPRICE2", "PRICE"])),
    ytm: finite(pick(row, ["YIELDCLOSE", "YIELDATWAP", "YIELD", "YIELDTOMATURITY", "EFFECTIVEYIELD"])),
    turnoverRub: turnover, primaryTurnoverRub: board === "PSAU" ? turnover || 0 : 0,
    value: finite(pick(row, ["VALUE", "VOLUME", "NUMTRADES"]))
  };
}

const oldQuotes = new Map((saved?.quotes || []).map((item) => [item.secid, item]));
const oldReports = new Map((saved?.reports || []).map((item) => [item.secid, item]));
const result = {
  version: 1, generatedAt: new Date().toISOString(), quotes: [], reports: [],
  issueTerms: { ...(saved?.issueTerms || {}) }, schedules: { ...(saved?.schedules || {}) },
  initialCouponRates: { ...(saved?.initialCouponRates || {}) }, keyRates: saved?.keyRates || []
};
const issues = aliases.map((alias, index) => ({ alias, secid: secids[index] }));

const quoteResults = await Promise.allSettled(issues.map(async ({ alias, secid }) => {
  const snapshot = await request(`${api}/engines/stock/markets/bonds/securities/${secid}.json?iss.meta=off&iss.only=securities,marketdata`);
  const [descriptionResult, couponBookResult, scheduleResult] = await Promise.allSettled([
    request(`${api}/securities/${secid}.json?iss.meta=off&iss.only=description`),
    request(`${api}/statistics/engines/stock/markets/bonds/bondization/${secid}.json?iss.meta=off&iss.only=coupons&start=0&limit=1`),
    request(`${api}/statistics/engines/stock/markets/bonds/bondization/${secid}.json?iss.meta=off&iss.only=coupons,amortizations&limit=100`)
  ]);
  const description = descriptionResult.status === "fulfilled" ? descriptionResult.value : {};
  const couponBook = couponBookResult.status === "fulfilled" ? couponBookResult.value : {};
  const schedule = scheduleResult.status === "fulfilled" ? scheduleResult.value : {};
  if (descriptionResult.status === "rejected") console.error(`Issue terms unavailable for ${alias}: ${descriptionResult.reason.message}`);
  if (couponBookResult.status === "rejected") console.error(`Initial coupon unavailable for ${alias}: ${couponBookResult.reason.message}`);
  if (scheduleResult.status === "rejected") console.error(`Payment schedule unavailable for ${alias}: ${scheduleResult.reason.message}`);
  const info = rows(snapshot.securities);
  const market = rows(snapshot.marketdata);
  const freshQuote = quoteFrom(info, market, alias, secid);
  const previousQuote = oldQuotes.get(secid) || {};
  const quote = { ...previousQuote, ...freshQuote };
  for (const [field, value] of Object.entries(quote)) {
    if ((value === null || value === undefined || value === "") && previousQuote[field] != null) quote[field] = previousQuote[field];
  }
  const terms = Object.fromEntries(rows(description.description).map((row) => [String(row.NAME).toUpperCase(), row.VALUE]));
  const issueCount = finite(terms.ISSUESIZE);
  const initialFace = finite(terms.INITIALFACEVALUE);
  const previousTerms = saved?.issueTerms?.[secid] || {};
  result.issueTerms[secid] = {
    ...previousTerms,
    maturityDate: terms.MATDATE || quote.maturityDate || previousTerms.maturityDate,
    issueDate: terms.ISSUEDATE || quote.issueDate || previousTerms.issueDate,
    emissionAmount: issueCount && initialFace ? issueCount * initialFace : quote.emissionAmount || previousTerms.emissionAmount
  };
  const firstCoupon = rows(couponBook.coupons)[0];
  const rate = finite(pick(firstCoupon, ["valueprc", "VALUEPRC"]));
  if (rate !== null) result.initialCouponRates[secid] = rate;
  result.schedules[secid] = {
    coupons: scheduleResult.status === "fulfilled"
      ? rows(schedule.coupons).map((row) => ({ date: row.COUPONDATE, value: finite(row.VALUE), rate: finite(row.VALUEPRC) }))
        .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date || ""))
      : saved?.schedules?.[secid]?.coupons || [],
    amortizations: scheduleResult.status === "fulfilled"
      ? rows(schedule.amortizations).map((row) => ({ date: row.AMORTDATE, value: finite(row.VALUE) }))
        .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date || "") && row.value !== null)
      : saved?.schedules?.[secid]?.amortizations || []
  };

  const old = oldReports.get(secid);
  const recent = old?.points?.length ? old.points.reduce((latest, point) => point.date > latest ? point.date : latest, historyStart) : historyStart;
  const needsHlocBackfill = old?.points?.some((point) => point.date >= historyStart && point.close != null && !Object.hasOwn(point, "open"));
  const from = !needsHlocBackfill && recent > historyStart ? new Date(Date.parse(`${recent}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10) : historyStart;
  const params = `from=${from}&till=${today}&iss.meta=off&iss.only=history,history.cursor`;
  let historyRows = await pagedRows(`${api}/history/engines/stock/markets/bonds/securities/${secid}.json?${params}`, "history").catch(() => []);
  const hasPrimary = historyRows.some((row) => String(row.BOARDID || "").toUpperCase() === "PSAU");
  const placementByDate = new Map();
  if (!hasPrimary && quote.issueDate && quote.issueDate >= from && quote.issueDate <= today) {
    const placement = await pagedRows(`${api}/history/engines/stock/markets/bonds/boards/PSAU/securities/${secid}.json?${params}`, "history").catch(() => []);
    for (const row of placement) {
      const amount = finite(row.VALUE);
      if (row.TRADEDATE && amount > 0) placementByDate.set(row.TRADEDATE, (placementByDate.get(row.TRADEDATE) || 0) + amount);
    }
  }
  const pointMap = new Map((old?.points || []).filter((point) => point.date >= historyStart).map((point) => [point.date, point]));
  for (const row of historyRows) {
    const point = historyPoint(row);
    if (point.date && (point.close !== null || point.turnoverRub !== null)) {
      const previous = pointMap.get(point.date);
      if (previous && point.primaryTurnoverRub === 0) point.primaryTurnoverRub = previous.primaryTurnoverRub || 0;
      pointMap.set(point.date, point);
    }
  }
  for (const [date, amount] of placementByDate) {
    const point = pointMap.get(date);
    if (point) {
      point.turnoverRub = (point.turnoverRub || 0) + amount;
      point.primaryTurnoverRub = amount;
    } else {
      pointMap.set(date, { date, close: null, ytm: null, turnoverRub: amount, primaryTurnoverRub: amount, value: null });
    }
  }
  const points = [...pointMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  result.quotes.push(quote);
  result.reports.push({ ...quote, ...result.issueTerms[secid], alias, secid, points });
}));

for (let index = 0; index < quoteResults.length; index++) {
  if (quoteResults[index].status === "fulfilled") continue;
  const secid = secids[index];
  const prior = oldQuotes.get(secid);
  if (prior) result.quotes.push(prior);
  const report = oldReports.get(secid);
  if (report) result.reports.push(report);
  console.error(`Keeping previous ${aliases[index]} data: ${quoteResults[index].reason?.message || "update failed"}`);
}

const missingAliases = issues.filter(({ secid }) => !result.quotes.some((quote) => quote.secid === secid)).map(({ alias }) => alias);
if (missingAliases.length) throw new Error(`No fresh or saved data for: ${missingAliases.join(", ")}`);

try {
  const rates = await request("https://kurs-rublya.ru/api/v1/key-rates/cbr/history/?limit=100");
  if (Array.isArray(rates.decisions) && rates.decisions.length) result.keyRates = rates.decisions;
} catch (error) {
  console.error(`Keeping previous key-rate history: ${error.message}`);
}

result.quotes.sort((a, b) => issues.findIndex((item) => item.alias === a.alias) - issues.findIndex((item) => item.alias === b.alias));
result.reports.sort((a, b) => issues.findIndex((item) => item.alias === a.alias) - issues.findIndex((item) => item.alias === b.alias));
await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, `${JSON.stringify(result)}\n`);
console.log(`Wrote shared cache at ${result.generatedAt}: ${result.quotes.length} quotes, ${result.reports.reduce((sum, item) => sum + item.points.length, 0)} daily history points.`);
