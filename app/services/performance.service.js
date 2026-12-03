const BlogPost = require("../models/blogpost.model");
const PerformanceDaily = require("../models/performanceDaily.model");
const PostDailyStat = require("../models/postDailyStat.model");
const CATEGORIES = require("../config/categories");
const { addDays, dayKey } = require("../utils/dates");

/**
 * Desempenho do blog para o painel (PERF-02): lê só do banco, nunca do Google.
 * Junta GA4 e Search Console (PerformanceDaily) com as leituras e favoritos
 * internos (PostDailyStat), por período, por categoria e por post.
 */
const PERIODS = [30, 90, 365];

const ZERO = () => ({
  views: 0, sessions: 0, users: 0, engagementSeconds: 0, keyEvents: 0, leads: 0,
  clicks: 0, impressions: 0, ctr: 0, position: 0,
  leituras: 0, favoritos: 0,
});

/** Soma as linhas diárias; CTR e posição saem das somas (posição ponderada por impressões) */
function fold(rows) {
  const t = ZERO();
  let posWeighted = 0;
  for (const r of rows) {
    for (const f of ["views", "sessions", "users", "engagementSeconds", "keyEvents", "leads", "clicks", "impressions"]) t[f] += r[f] || 0;
    posWeighted += (r.position || 0) * (r.impressions || 0);
  }
  t.ctr = t.impressions ? t.clicks / t.impressions : 0;
  t.position = t.impressions ? posWeighted / t.impressions : 0;
  return t;
}

async function totalsFor(from, to) {
  const [rows, internal] = await Promise.all([
    PerformanceDaily.find({ day: { $gte: from, $lte: to } }).lean(),
    PostDailyStat.aggregate([
      { $match: { day: { $gte: from, $lte: to } } },
      { $group: { _id: "$post", leituras: { $sum: "$views" }, favoritos: { $sum: "$favorites" } } },
    ]),
  ]);
  return { rows, internal };
}

function summarize({ rows, internal }) {
  const t = fold(rows);
  for (const i of internal) {
    t.leituras += i.leituras;
    t.favoritos += i.favoritos;
  }
  return t;
}

async function buildPerformance(days, now = new Date()) {
  const end = dayKey(now);
  const start = addDays(end, -(days - 1));
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(days - 1));

  const [current, previous, posts, last] = await Promise.all([
    totalsFor(start, end),
    totalsFor(prevStart, prevEnd),
    BlogPost.find({ published: true, deletedAt: null }).select("title slug category").lean(),
    PerformanceDaily.findOne().sort({ collectedAt: -1 }).select("collectedAt").lean(),
  ]);

  const byPost = new Map(posts.map((p) => [String(p._id), { rows: [], leituras: 0, favoritos: 0 }]));
  for (const r of current.rows) byPost.get(String(r.post))?.rows.push(r);
  for (const i of current.internal) {
    const slot = byPost.get(String(i._id));
    if (slot) {
      slot.leituras = i.leituras;
      slot.favoritos = i.favoritos;
    }
  }

  const porPost = posts
    .map((p) => {
      const slot = byPost.get(String(p._id));
      return {
        _id: p._id,
        title: p.title,
        slug: p.slug,
        category: p.category,
        ...fold(slot.rows),
        leituras: slot.leituras,
        favoritos: slot.favoritos,
      };
    })
    .sort((a, b) => b.views - a.views || b.leituras - a.leituras || a.title.localeCompare(b.title));

  const porCategoria = CATEGORIES.map((c) => {
    const items = porPost.filter((p) => p.category === c.slug);
    const total = fold(items.flatMap((p) => byPost.get(String(p._id)).rows));
    total.leituras = items.reduce((s, p) => s + p.leituras, 0);
    total.favoritos = items.reduce((s, p) => s + p.favoritos, 0);
    return { category: c.slug, label: c.label, posts: items.length, ...total };
  }).sort((a, b) => b.views - a.views || b.leituras - a.leituras);

  return {
    days,
    periodo: { inicio: start, fim: end },
    periodoAnterior: { inicio: prevStart, fim: prevEnd },
    resumo: { atual: summarize(current), anterior: summarize(previous) },
    porCategoria,
    porPost,
    ultimaColeta: last?.collectedAt ? last.collectedAt.toISOString() : null,
  };
}

module.exports = { buildPerformance, PERIODS };
