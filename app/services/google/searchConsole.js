const { googlePost, SCOPES } = require("./serviceAccount");

/**
 * Search Console searchAnalytics.query (somente leitura): uma linha por dia e
 * página. Config: GSC_SITE_URL exatamente como no Search Console
 * (ex.: "sc-domain:marck0101.com.br" ou "https://blog.marck0101.com.br/").
 */
function pathOf(page) {
  try {
    return new URL(page).pathname;
  } catch {
    return page;
  }
}

/**
 * Soma linhas que caem na mesma chave (ex.: a mesma página com e sem barra final):
 * cliques e impressões somam, posição vira média ponderada por impressões.
 */
function mergeRows(rows, keyOf) {
  const merged = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    const cur = merged.get(key);
    if (!cur) merged.set(key, { ...row });
    else {
      const imp = cur.impressions + row.impressions;
      cur.position = imp ? (cur.position * cur.impressions + row.position * row.impressions) / imp : cur.position;
      cur.clicks += row.clicks;
      cur.impressions = imp;
    }
  }
  return [...merged.values()].map((r) => ({ ...r, ctr: r.impressions ? r.clicks / r.impressions : 0 }));
}

const queryUrl = (siteUrl) =>
  `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;

const metricsOf = (r) => ({ clicks: r.clicks || 0, impressions: r.impressions || 0, position: r.position || 0 });

/** [{ day, pagePath, clicks, impressions, ctr, position }] */
async function fetchGscPages({ siteUrl, startDate, endDate }) {
  const body = await googlePost(queryUrl(siteUrl), [SCOPES.searchConsole], {
    startDate,
    endDate,
    dimensions: ["date", "page"],
    rowLimit: 25000,
  });
  const rows = (body.rows || []).map((r) => ({ day: r.keys?.[0] || "", pagePath: pathOf(r.keys?.[1] || ""), ...metricsOf(r) }));
  return mergeRows(rows, (r) => `${r.day}|${r.pagePath}`);
}

/**
 * Busca × página no período inteiro, sem quebra por dia (PERF-04, "Quase lá").
 * [{ query, pagePath, clicks, impressions, ctr, position }]
 */
async function fetchGscQueries({ siteUrl, startDate, endDate }) {
  const body = await googlePost(queryUrl(siteUrl), [SCOPES.searchConsole], {
    startDate,
    endDate,
    dimensions: ["query", "page"],
    rowLimit: 25000,
  });
  // Sem barra final: /blog/x e /blog/x/ são o mesmo post e viram uma linha só
  const rows = (body.rows || []).map((r) => ({ query: r.keys?.[0] || "", pagePath: pathOf(r.keys?.[1] || "").replace(/(.)\/+$/, "$1"), ...metricsOf(r) }));
  return mergeRows(rows.filter((r) => r.query), (r) => JSON.stringify([r.query, r.pagePath]));
}

module.exports = { fetchGscPages, fetchGscQueries, pathOf };
