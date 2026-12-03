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

module.exports = { fetchGa4Pages, FUNNEL_EVENTS, FUNNEL_FIELDS };
