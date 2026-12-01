const BlogPost = require("../models/blogpost.model");
const PerformanceDaily = require("../models/performanceDaily.model");
const PostDailyStat = require("../models/postDailyStat.model");
const SearchQueryPage = require("../models/searchQueryPage.model");
const Subscriber = require("../models/subscriber.model");
const CATEGORIES = require("../config/categories");
const { addDays, dayKey, startOfDay, endOfDay } = require("../utils/dates");

/**
 * Desempenho do blog para o painel (PERF-02): lê só do banco, nunca do Google.
 * Junta GA4 e Search Console (PerformanceDaily) com as leituras e favoritos
 * internos (PostDailyStat), por período, por categoria e por post.
 */
const PERIODS = [30, 90, 365];

const ZERO = () => ({
  views: 0, sessions: 0, users: 0, engagementSeconds: 0, keyEvents: 0, ctaClicks: 0, formStarts: 0, leads: 0,
  clicks: 0, impressions: 0, ctr: 0, position: 0,
  leituras: 0, favoritos: 0,
});

/** Soma as linhas diárias; CTR e posição saem das somas (posição ponderada por impressões) */
function fold(rows) {
  const t = ZERO();
  let posWeighted = 0;
  for (const r of rows) {
    for (const f of ["views", "sessions", "users", "engagementSeconds", "keyEvents", "ctaClicks", "formStarts", "leads", "clicks", "impressions"]) t[f] += r[f] || 0;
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

/** Período de `days` dias terminando hoje (Brasília): { start, end } */
function periodOf(days, now) {
  const end = dayKey(now);
  return { start: addDays(end, -(days - 1)), end };
}

async function buildPerformance(days, now = new Date()) {
  const { start, end } = periodOf(days, now);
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

/**
 * "Quase lá no Google" (PERF-04): buscas em que um post aparece entre a 4ª e a
 * 20ª posição média, com impressões suficientes para valer o esforço. Subir
 * algumas posições aí rende cliques sem escrever post novo.
 * Lê o retrato dos últimos 28 dias que a coleta diária grava (SearchQueryPage).
 */
const QUASE_LA = {
  POSICAO_MIN: 4,
  POSICAO_MAX: 20,
  IMPRESSOES_MIN: 50,
  LIMITE: 50,
};

async function buildQuaseLa({ limits = QUASE_LA } = {}) {
  const [rows, last] = await Promise.all([
    SearchQueryPage.find({
      post: { $ne: null },
      position: { $gte: limits.POSICAO_MIN, $lte: limits.POSICAO_MAX },
      impressions: { $gte: limits.IMPRESSOES_MIN },
    })
      .sort({ impressions: -1, position: 1 })
      .populate({ path: "post", select: "title slug category published deletedAt" })
      .lean(),
    SearchQueryPage.findOne().sort({ collectedAt: -1 }).select("collectedAt startDate endDate").lean(),
  ]);

  // Só posts que existem e estão no ar (o painel oferece "Editar post")
  const itens = rows
    .filter((r) => r.post && r.post.published && !r.post.deletedAt)
    .slice(0, limits.LIMITE)
    .map((r) => ({
      query: r.query,
      pagePath: r.pagePath,
      post: { _id: r.post._id, title: r.post.title, slug: r.post.slug, category: r.post.category },
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));

  return {
    janela: last ? { inicio: last.startDate, fim: last.endDate } : null,
    limiares: { posicaoMin: limits.POSICAO_MIN, posicaoMax: limits.POSICAO_MAX, impressoesMin: limits.IMPRESSOES_MIN },
    itens,
    ultimaColeta: last?.collectedAt ? last.collectedAt.toISOString() : null,
  };
}

// Inscrições que não passam pelo formulário do site (não geram generate_lead)
const OFF_SITE_SOURCES = ["manual", "import"];

const rate = (part, whole) => (whole ? part / whole : null);

/**
 * Funil da newsletter (PERF-04) no período: cliques no convite → início do
 * formulário → generate_lead (GA4), comparado com as assinaturas novas do banco.
 * O banco é a fonte da verdade; diferença grande indica bloqueador de anúncio,
 * consentimento recusado ou teste. Taxas são null quando a etapa anterior é zero.
 */
async function buildNewsletterFunnel(days, now = new Date()) {
  const { start, end } = periodOf(days, now);
  const createdAt = { $gte: startOfDay(start), $lte: endOfDay(end) };
  const [totals, novosSite, novosTotal] = await Promise.all([
    PerformanceDaily.aggregate([
      { $match: { source: "ga4", day: { $gte: start, $lte: end } } },
      { $group: { _id: null, ctaClicks: { $sum: "$ctaClicks" }, formStarts: { $sum: "$formStarts" }, leads: { $sum: "$leads" } } },
    ]),
    Subscriber.countDocuments({ createdAt, "source.location": { $nin: OFF_SITE_SOURCES } }),
    Subscriber.countDocuments({ createdAt }),
  ]);
  const { ctaClicks = 0, formStarts = 0, leads = 0 } = totals[0] || {};

  return {
    days,
    periodo: { inicio: start, fim: end },
    etapas: { ctaClicks, formStarts, leads },
    taxas: {
      cliqueParaFormulario: rate(formStarts, ctaClicks),
      formularioParaLead: rate(leads, formStarts),
      cliqueParaLead: rate(leads, ctaClicks),
    },
    assinantes: { novosPeloSite: novosSite, novosTotal },
    // > 0: o banco registrou assinaturas que o GA4 não viu; < 0: o GA4 contou lead sem assinatura nova
    diferenca: novosSite - leads,
  };
}

module.exports = { buildPerformance, buildQuaseLa, buildNewsletterFunnel, PERIODS, QUASE_LA, OFF_SITE_SOURCES };
