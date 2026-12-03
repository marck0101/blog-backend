const BlogPost = require("../../models/blogpost.model");
const PerformanceDaily = require("../../models/performanceDaily.model");
const SearchQueryPage = require("../../models/searchQueryPage.model");
const WebVitalsField = require("../../models/webVitalsField.model");
const { addDays, dayKey } = require("../../utils/dates");
const { hasCredential } = require("./serviceAccount");
const { fetchGa4Pages, fetchGa4Vitals, FUNNEL_FIELDS } = require("./analytics");
const { fetchGscPages, fetchGscQueries } = require("./searchConsole");

/**
 * Coleta diária do GA4 e do Search Console para o painel (PERF-01).
 * Sem credencial ou sem os IDs, fica desligada: avisa uma vez e não faz nada.
 * Reprocessa os últimos dias (GA4 e Search Console revisam números recentes).
 */
const REPROCESS_DAYS = 7;
// Janela das buscas × página do "Quase lá" (PERF-04), a mesma padrão do Search Console
const QUERY_WINDOW_DAYS = 28;
const POST_PATH = /^\/blog\/([^/?#]+)\/?$/;

let warned = false;
const warnOnce = (msg) => {
  if (warned) return;
  warned = true;
  console.warn(`[google] ${msg}`);
};
const resetWarning = () => {
  warned = false;
};

function settings(env = process.env) {
  const propertyId = env.GA4_PROPERTY_ID;
  const siteUrl = env.GSC_SITE_URL;
  if (!hasCredential(env) || (!propertyId && !siteUrl)) return null;
  return { propertyId, siteUrl };
}

/** Cliente real: chama as APIs do Google. Os testes passam um falso no lugar. */
function createGoogleClient({ propertyId, siteUrl }) {
  return {
    ga4: propertyId ? (range) => fetchGa4Pages({ propertyId, ...range }) : null,
    ga4Vitals: propertyId ? (range) => fetchGa4Vitals({ propertyId, ...range }) : null,
    gsc: siteUrl ? (range) => fetchGscPages({ siteUrl, ...range }) : null,
    gscQueries: siteUrl ? (range) => fetchGscQueries({ siteUrl, ...range }) : null,
  };
}

/** slug atual e slugs antigos → _id do post (o slug atual vence em caso de conflito) */
async function slugIndex() {
  const posts = await BlogPost.find({}).select("slug previousSlugs").lean();
  const map = new Map();
  for (const p of posts) for (const old of p.previousSlugs || []) map.set(old, p._id);
  for (const p of posts) map.set(p.slug, p._id);
  return map;
}

function postFor(pagePath, index) {
  const m = POST_PATH.exec(pagePath);
  if (!m) return null;
  let slug = m[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    /* mantém o texto cru */
  }
  return index.get(slug) || null;
}

const GA4_FIELDS = ["views", "sessions", "users", "engagementSeconds", "keyEvents", ...FUNNEL_FIELDS];
const GSC_FIELDS = ["clicks", "impressions", "ctr", "position"];

async function save(source, rows, fields, index, collectedAt) {
  if (!rows.length) return 0;
  const ops = rows.map((r) => ({
    updateOne: {
      filter: { day: r.day, source, pagePath: r.pagePath },
      update: {
        $set: { post: postFor(r.pagePath, index), collectedAt, ...Object.fromEntries(fields.map((f) => [f, r[f] || 0])) },
      },
      upsert: true,
    },
  }));
  await PerformanceDaily.bulkWrite(ops, { ordered: false });
  return rows.length;
}

/**
 * Retrato das buscas × página da janela: regrava tudo e apaga o que não voltou
 * nesta coleta. Se o Google falhar antes daqui, o retrato anterior fica.
 */
async function saveQueries(rows, range, index, collectedAt) {
  if (rows.length) {
    await SearchQueryPage.bulkWrite(
      rows.map((r) => ({
        updateOne: {
          filter: { query: r.query, pagePath: r.pagePath },
          update: {
            $set: {
              post: postFor(r.pagePath, index),
              ...Object.fromEntries(GSC_FIELDS.map((f) => [f, r[f] || 0])),
              ...range,
              collectedAt,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }
  await SearchQueryPage.deleteMany({ collectedAt: { $ne: collectedAt } });
  return rows.length;
}

/** Retrato dos Core Web Vitals de campo (PERF-05), mesmo esquema do saveQueries */
async function saveVitals(rows, range, collectedAt) {
  if (rows.length) {
    await WebVitalsField.bulkWrite(
      rows.map((r) => ({
        updateOne: {
          filter: { pagePath: r.pagePath },
          update: { $set: { lcp: r.lcp, inp: r.inp, cls: r.cls, ...range, collectedAt } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }
  await WebVitalsField.deleteMany({ collectedAt: { $ne: collectedAt } });
  return rows.length;
}

/**
 * Devolve { status: "desligado" | "ok" | "parcial", ga4, gsc, gscQueries, errors }.
 * Uma fonte que falha não impede a outra; os erros voltam em `errors`.
 */
async function collectPerformance({ now = new Date(), days = REPROCESS_DAYS, client, env = process.env } = {}) {
  const cfg = settings(env);
  if (!client && !cfg) {
    warnOnce("coleta do GA4/Search Console desligada: faltam GOOGLE_SERVICE_ACCOUNT_JSON e GA4_PROPERTY_ID/GSC_SITE_URL");
    return { status: "desligado", ga4: 0, gsc: 0, gscQueries: 0, errors: [] };
  }
  const google = client || createGoogleClient(cfg);
  const range = { startDate: addDays(dayKey(now), -days), endDate: addDays(dayKey(now), -1) };
  const index = await slugIndex();
  const queryRange = { startDate: addDays(dayKey(now), -QUERY_WINDOW_DAYS), endDate: range.endDate };
  const summary = { status: "ok", ga4: 0, gsc: 0, gscQueries: 0, errors: [] };

  for (const [name, fetcher, fields] of [
    ["ga4", google.ga4, GA4_FIELDS],
    ["gsc", google.gsc, GSC_FIELDS],
  ]) {
    if (!fetcher) continue;
    try {
      summary[name] = await save(name, await fetcher(range), fields, index, now);
    } catch (err) {
      summary.errors.push(`${name === "ga4" ? "GA4" : "Search Console"}: ${err.message}`);
    }
  }
  if (google.gscQueries) {
    try {
      summary.gscQueries = await saveQueries(await google.gscQueries(queryRange), queryRange, index, now);
    } catch (err) {
      summary.errors.push(`Search Console (buscas): ${err.message}`);
    }
  }
  // Core Web Vitals de campo (PERF-05): mesma janela de 28 dias, uma chamada a mais
  if (google.ga4Vitals) {
    try {
      summary.ga4Vitals = await saveVitals(await google.ga4Vitals(queryRange), queryRange, now);
    } catch (err) {
      summary.errors.push(`GA4 (Web Vitals): ${err.message}`);
    }
  }
  if (summary.errors.length) summary.status = "parcial";
  return summary;
}

module.exports = { collectPerformance, createGoogleClient, postFor, resetWarning, settings, REPROCESS_DAYS, QUERY_WINDOW_DAYS };
