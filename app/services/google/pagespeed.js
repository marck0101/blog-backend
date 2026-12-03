/**
 * PageSpeed Insights API v5 (PERF-05): nota de laboratório (Lighthouse) no celular.
 * Sem SDK: fetch puro. Chave em PAGESPEED_API_KEY (chave de API simples do Google
 * Cloud, só com a "PageSpeed Insights API" liberada). Cada chamada leva ~20 s.
 */
const ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const STRATEGY = "mobile";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const audit = (lh, id) => num(lh.audits?.[id]?.numericValue);

/**
 * Corpo da resposta → { nota, lcpMs, cls, tbtMs, fcpMs, inpMs, lighthouseEm }.
 * INP não existe em laboratório (precisa de interação real): fica null e o TBT
 * entra como o equivalente de laboratório. Sem `lighthouseResult`, erro.
 */
function parsePageSpeed(body) {
  const lh = body?.lighthouseResult;
  if (!lh) throw new Error("resposta do PageSpeed sem lighthouseResult");
  const score = num(lh.categories?.performance?.score);
  const round = (v) => (v === null ? null : Math.round(v));
  const cls = audit(lh, "cumulative-layout-shift");
  return {
    nota: score === null ? null : Math.round(score * 100),
    lcpMs: round(audit(lh, "largest-contentful-paint")),
    cls: cls === null ? null : Math.round(cls * 1000) / 1000,
    tbtMs: round(audit(lh, "total-blocking-time")),
    fcpMs: round(audit(lh, "first-contentful-paint")),
    inpMs: null,
    lighthouseEm: lh.fetchTime ? new Date(lh.fetchTime) : null,
  };
}

/** Mede uma URL. A chave nunca aparece na mensagem de erro. */
async function fetchPageSpeed({ url, key, timeoutMs }) {
  const qs = new URLSearchParams({ url, strategy: STRATEGY, category: "performance", key });
  let res;
  try {
    res = await fetch(`${ENDPOINT}?${qs}`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const msg = err.name === "TimeoutError" || err.name === "AbortError" ? `sem resposta em ${Math.round(timeoutMs / 1000)} s` : err.message;
    throw new Error(`PageSpeed: ${msg}`.replaceAll(key, "***"));
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`PageSpeed: ${body.error?.message || `HTTP ${res.status}`}`.replaceAll(key, "***"));
  return parsePageSpeed(body);
}

module.exports = { fetchPageSpeed, parsePageSpeed, STRATEGY, ENDPOINT };
