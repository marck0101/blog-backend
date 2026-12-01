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

/**
 * [{ day, pagePath, views, sessions, users, engagementSeconds, keyEvents, leads }]
 * Duas chamadas: métricas gerais e o evento generate_lead por página.
 */
async function fetchGa4Pages({ propertyId, startDate, endDate }) {
  const [general, leads] = await Promise.all([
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
      dimensions: [{ name: "date" }, { name: "pagePath" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { matchType: "EXACT", value: "generate_lead" } } },
      limit: 10000,
    }),
  ]);

  const merged = new Map();
  for (const r of parseRows(general, ["views", "sessions", "users", "engagementSeconds", "keyEvents"])) {
    merged.set(`${r.day}|${r.pagePath}`, { ...r, leads: 0 });
  }
  for (const r of parseRows(leads, ["leads"])) {
    const key = `${r.day}|${r.pagePath}`;
    const current = merged.get(key);
    if (current) current.leads = r.leads;
    else merged.set(key, { day: r.day, pagePath: r.pagePath, views: 0, sessions: 0, users: 0, engagementSeconds: 0, keyEvents: 0, leads: r.leads });
  }
  return [...merged.values()];
}

module.exports = { fetchGa4Pages };
