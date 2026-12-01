const { googlePost, SCOPES } = require("./serviceAccount");

/**
 * GA4 Data API (somente leitura): uma linha por dia e página.
 * Config: GA4_PROPERTY_ID = ID numérico da propriedade.
 */
const reportUrl = (propertyId) =>
  `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`;

// GA4 devolve a data como "YYYYMMDD"
const toDay = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

function parseRows(body, metricNames) {
  return (body.rows || []).map((row) => {
    const out = { day: toDay(row.dimensionValues?.[0]?.value || ""), pagePath: row.dimensionValues?.[1]?.value || "" };
    metricNames.forEach((name, i) => {
      out[name] = Number(row.metricValues?.[i]?.value) || 0;
    });
    return out;
  });
}

// Funil da newsletter (PERF-04): nome do evento no GA4 → campo gravado
const FUNNEL_EVENTS = {
  newsletter_cta_click: "ctaClicks",
  newsletter_form_start: "formStarts",
  generate_lead: "leads",
};
const FUNNEL_FIELDS = Object.values(FUNNEL_EVENTS);
const emptyFunnel = () => Object.fromEntries(FUNNEL_FIELDS.map((f) => [f, 0]));

/**
 * [{ day, pagePath, views, sessions, users, engagementSeconds, keyEvents, ctaClicks, formStarts, leads }]
 * Duas chamadas: métricas gerais e os eventos do funil da newsletter por página.
 */
async function fetchGa4Pages({ propertyId, startDate, endDate }) {
  const [general, events] = await Promise.all([
    googlePost(reportUrl(propertyId), [SCOPES.analytics], {
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: "date" }, { name: "pagePath" }],
      metrics: [
        { name: "screenPageViews" },
        { name: "sessions" },
        { name: "totalUsers" },
        { name: "userEngagementDuration" },
        { name: "keyEvents" },
      ],
      limit: 10000,
    }),
    googlePost(reportUrl(propertyId), [SCOPES.analytics], {
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: "date" }, { name: "pagePath" }, { name: "eventName" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: Object.keys(FUNNEL_EVENTS) } } },
      limit: 10000,
    }),
  ]);

  const merged = new Map();
  for (const r of parseRows(general, ["views", "sessions", "users", "engagementSeconds", "keyEvents"])) {
    merged.set(`${r.day}|${r.pagePath}`, { ...r, ...emptyFunnel() });
  }
  for (const row of events.rows || []) {
    const day = toDay(row.dimensionValues?.[0]?.value || "");
    const pagePath = row.dimensionValues?.[1]?.value || "";
    const field = FUNNEL_EVENTS[row.dimensionValues?.[2]?.value];
    if (!field) continue;
    const key = `${day}|${pagePath}`;
    if (!merged.has(key)) {
      merged.set(key, { day, pagePath, views: 0, sessions: 0, users: 0, engagementSeconds: 0, keyEvents: 0, ...emptyFunnel() });
    }
    merged.get(key)[field] += Number(row.metricValues?.[0]?.value) || 0;
  }
  return [...merged.values()];
}

// Core Web Vitals de campo (PERF-05): o front (web-vitals) manda eventos "LCP", "INP" e
// "CLS" com `value` = ms arredondado (CLS × 1000). A Data API só soma o `value`
// (eventValue) e conta os eventos: dá a MÉDIA por página, não o p75 do Google. O p75
// exigiria registrar uma métrica personalizada no GA4; por isso o painel diz "média".
const VITALS_EVENTS = ["LCP", "INP", "CLS"];

/** Caminho sem barra final ("/blog/a/" e "/blog/a" são a mesma página) */
const normalizePath = (p) => (p.length > 1 ? p.replace(/\/+$/, "") || "/" : p);

/**
 * [{ pagePath, lcp: { media, amostras }, inp, cls }] na janela, por página.
 * Métrica sem evento na página fica null. CLS volta na escala normal (0,1 e não 100).
 */
async function fetchGa4Vitals({ propertyId, startDate, endDate }) {
  const body = await googlePost(reportUrl(propertyId), [SCOPES.analytics], {
    dateRanges: [{ startDate, endDate }],
    dimensions: [{ name: "pagePath" }, { name: "eventName" }],
    metrics: [{ name: "eventCount" }, { name: "eventValue" }],
    dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: VITALS_EVENTS } } },
    limit: 10000,
  });
  const sums = new Map();
  for (const row of body.rows || []) {
    const pagePath = normalizePath(row.dimensionValues?.[0]?.value || "");
    const name = row.dimensionValues?.[1]?.value;
    if (!pagePath || !VITALS_EVENTS.includes(name)) continue;
    if (!sums.has(pagePath)) sums.set(pagePath, {});
    const slot = (sums.get(pagePath)[name] ||= { count: 0, total: 0 });
    slot.count += Number(row.metricValues?.[0]?.value) || 0;
    slot.total += Number(row.metricValues?.[1]?.value) || 0;
  }
  // ms inteiros para LCP/INP; CLS com 3 casas
  const ms = (s) => (s?.count ? { media: Math.round(s.total / s.count), amostras: s.count } : null);
  const cls = (s) => (s?.count ? { media: Math.round(s.total / s.count) / 1000, amostras: s.count } : null);
  return [...sums].map(([pagePath, s]) => ({ pagePath, lcp: ms(s.LCP), inp: ms(s.INP), cls: cls(s.CLS) }));
}

module.exports = { fetchGa4Pages, fetchGa4Vitals, normalizePath, FUNNEL_EVENTS, FUNNEL_FIELDS, VITALS_EVENTS };
