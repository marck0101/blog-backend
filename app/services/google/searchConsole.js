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

/** [{ day, pagePath, clicks, impressions, ctr, position }] */
async function fetchGscPages({ siteUrl, startDate, endDate }) {
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const body = await googlePost(url, [SCOPES.searchConsole], {
    startDate,
    endDate,
    dimensions: ["date", "page"],
    rowLimit: 25000,
  });
  const merged = new Map();
  for (const r of body.rows || []) {
    const day = r.keys?.[0] || "";
    const pagePath = pathOf(r.keys?.[1] || "");
    const key = `${day}|${pagePath}`;
    const row = { day, pagePath, clicks: r.clicks || 0, impressions: r.impressions || 0, position: r.position || 0 };
    const cur = merged.get(key);
    if (!cur) merged.set(key, row);
    else {
      // mesma página com URLs diferentes (ex.: com e sem barra final): posição média ponderada
      const imp = cur.impressions + row.impressions;
      cur.position = imp ? (cur.position * cur.impressions + row.position * row.impressions) / imp : cur.position;
      cur.clicks += row.clicks;
      cur.impressions = imp;
    }
  }
  return [...merged.values()].map((r) => ({ ...r, ctr: r.impressions ? r.clicks / r.impressions : 0 }));
}

module.exports = { fetchGscPages, pathOf };
