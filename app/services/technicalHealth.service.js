const BlogPost = require("../models/blogpost.model");
const PageSpeedRun = require("../models/pageSpeedRun.model");
const PerformanceDaily = require("../models/performanceDaily.model");
const WebVitalsField = require("../models/webVitalsField.model");
const { SITE_URL } = require("../config/urls");
const { addDays, dayKey } = require("../utils/dates");
const { fetchPageSpeed, STRATEGY } = require("./google/pagespeed");
const { settings: googleSettings } = require("./google/collect");

/**
 * Saúde técnica (PERF-05): PageSpeed (celular) da home e dos posts mais vistos,
 * no máximo uma medição por URL por semana, em rodízio dentro da rotina diária.
 *
 * Tempo (Vercel Hobby: cron diário, função de até 60 s; cada chamada ~20 s): a
 * etapa só começa uma chamada se ainda couber o tempo-limite inteiro dela antes
 * do prazo da rotina. Na prática, 1 URL por dia (2 quando o Google responde
 * rápido); com 6 URLs, cada uma é medida a cada ~6–7 dias.
 */
const TOP_POSTS = 5;
const WEEK_DAYS = 7;
const VIEWS_WINDOW_DAYS = 28;
const PSI_TIMEOUT_MS = 30_000; // tempo-limite de uma chamada
const BUDGET_MS = 45_000; // prazo da etapa, contado do início da rotina diária
const MAX_PER_RUN = 2;

let warned = false;
const warnOnce = (msg) => {
  if (warned) return;
  warned = true;
  console.warn(`[pagespeed] ${msg}`);
};
const resetWarning = () => {
  warned = false;
};

const apiKey = (env = process.env) => env.PAGESPEED_API_KEY || null;

/**
 * URLs acompanhadas: a home e os 5 posts no ar com mais visualizações no GA4 nos
 * últimos 28 dias. Sem dados do GA4 (coleta desligada ou blog novo), completa com
 * o contador interno de leituras do post.
 */
async function trackedPages(now = new Date()) {
  const posts = await BlogPost.find({ published: true, deletedAt: null }).select("title slug views").lean();
  const byId = new Map(posts.map((p) => [String(p._id), p]));
  const today = dayKey(now);
  const ranked = await PerformanceDaily.aggregate([
    { $match: { source: "ga4", post: { $ne: null }, day: { $gte: addDays(today, -VIEWS_WINDOW_DAYS), $lte: today } } },
    { $group: { _id: "$post", views: { $sum: "$views" } } },
    { $match: { views: { $gt: 0 } } },
    { $sort: { views: -1, _id: 1 } },
  ]);
  const chosen = [];
  for (const r of ranked) {
    const p = byId.get(String(r._id));
    if (p && chosen.length < TOP_POSTS) chosen.push(p);
  }
  const fallback = posts
    .filter((p) => !chosen.includes(p))
    .sort((a, b) => (b.views || 0) - (a.views || 0) || a.slug.localeCompare(b.slug));
  while (chosen.length < TOP_POSTS && fallback.length) chosen.push(fallback.shift());

  return [
    { url: `${SITE_URL}/`, pagePath: "/", tipo: "home", post: null },
    ...chosen.map((p) => ({
      url: `${SITE_URL}/blog/${p.slug}`,
      pagePath: `/blog/${p.slug}`,
      tipo: "post",
      post: { _id: p._id, title: p.title, slug: p.slug },
    })),
  ];
}

/** Última medição boa e última tentativa (boa ou não) de cada URL */
async function lastRuns(urls) {
  const latest = (match) =>
    PageSpeedRun.aggregate([
      { $match: { url: { $in: urls }, ...match } },
      { $sort: { measuredAt: -1 } },
      { $group: { _id: "$url", doc: { $first: "$$ROOT" } } },
    ]);
  const [attempts, oks] = await Promise.all([latest({}), latest({ ok: true })]);
  const okByUrl = new Map(oks.map((r) => [r._id, r.doc]));
  return new Map(attempts.map((r) => [r._id, { lastAttempt: r.doc, lastOk: okByUrl.get(r._id) || null }]));
}

/** Dia a partir do qual a URL pode ser medida de novo (null = já pode) */
const nextAllowedDay = (lastOk) => (lastOk ? addDays(lastOk.day, WEEK_DAYS) : null);

/**
 * URLs que podem ser medidas hoje, na ordem do rodízio: nunca tentadas primeiro
 * (a home na frente), depois a tentativa mais antiga.
 */
function dueInOrder(pages, runs, today) {
  return pages
    .map((page, i) => ({ page, i, run: runs.get(page.url) }))
    .filter(({ run }) => {
      const next = nextAllowedDay(run?.lastOk);
      return !next || today >= next;
    })
    .sort((a, b) => {
      const ta = a.run?.lastAttempt?.measuredAt?.getTime() ?? -Infinity;
      const tb = b.run?.lastAttempt?.measuredAt?.getTime() ?? -Infinity;
      return ta - tb || a.i - b.i;
    })
    .map(({ page }) => page);
}

/**
 * Etapa da rotina diária. Devolve { status: "desligado" | "ok" | "parcial" | "nada a medir",
 * medidas, pendentes, errors }. Nunca lança por falha do Google; cada erro vira item de `errors`.
 * `deadline`/`clock` em ms (testes passam um relógio falso); `measure` substitui o fetch.
 */
async function runPageSpeed({
  now = new Date(),
  env = process.env,
  clock = Date.now,
  deadline = clock() + BUDGET_MS,
  measure,
} = {}) {
  const key = apiKey(env);
  if (!key && !measure) {
    warnOnce("PageSpeed desligado: falta PAGESPEED_API_KEY");
    return { status: "desligado", medidas: 0, pendentes: 0, errors: [] };
  }
  const run = measure || ((url, timeoutMs) => fetchPageSpeed({ url, key, timeoutMs }));

  const pages = await trackedPages(now);
  const today = dayKey(now);
  const due = dueInOrder(pages, await lastRuns(pages.map((p) => p.url)), today);
  const summary = { status: "ok", medidas: 0, pendentes: due.length, errors: [] };
  if (!due.length) return { ...summary, status: "nada a medir" };

  for (const page of due) {
    if (summary.medidas + summary.errors.length >= MAX_PER_RUN) break;
    const remaining = deadline - clock();
    if (remaining < PSI_TIMEOUT_MS) break; // a chamada inteira não cabe mais no prazo
    const base = { url: page.url, pagePath: page.pagePath, post: page.post?._id || null, strategy: STRATEGY, measuredAt: new Date(now), day: today };
    try {
      const r = await run(page.url, PSI_TIMEOUT_MS);
      await PageSpeedRun.create({ ...base, ok: true, nota: r.nota, lcpMs: r.lcpMs, cls: r.cls, tbtMs: r.tbtMs, fcpMs: r.fcpMs, inpMs: r.inpMs ?? null });
      summary.medidas++;
    } catch (err) {
      await PageSpeedRun.create({ ...base, ok: false, error: String(err.message).slice(0, 300) });
      summary.errors.push(`${page.pagePath}: ${err.message}`);
    }
    summary.pendentes--;
  }
  if (summary.errors.length) summary.status = "parcial";
  return summary;
}

const lab = (r) =>
  r && {
    nota: r.nota,
    lcpMs: r.lcpMs,
    cls: r.cls,
    tbtMs: r.tbtMs,
    fcpMs: r.fcpMs,
    inpMs: r.inpMs,
    medidoEm: r.measuredAt.toISOString(),
  };

/**
 * GET /api/dashboard/performance/saude-tecnica: lê só do banco.
 * `campo` = média dos visitantes no GA4 (28 dias); null com `campoMotivo` quando não há.
 */
async function buildSaudeTecnica(now = new Date(), env = process.env) {
  const pages = await trackedPages(now);
  const [runs, vitals] = await Promise.all([
    lastRuns(pages.map((p) => p.url)),
    WebVitalsField.find({ pagePath: { $in: pages.map((p) => p.pagePath) } }).lean(),
  ]);
  const vitalsByPath = new Map(vitals.map((v) => [v.pagePath, v]));
  const ga4 = Boolean(googleSettings(env)?.propertyId);

  return {
    configurado: Boolean(apiKey(env)),
    campoConfigurado: ga4,
    estrategia: STRATEGY,
    intervaloDias: WEEK_DAYS,
    paginas: pages.map((page) => {
      const run = runs.get(page.url);
      const v = vitalsByPath.get(page.pagePath);
      const attempt = run?.lastAttempt;
      const campo = v && (v.lcp || v.inp || v.cls)
        ? { fonte: "ga4", tipo: "media", periodo: { inicio: v.startDate, fim: v.endDate }, lcpMs: v.lcp || null, inpMs: v.inp || null, cls: v.cls || null }
        : null;
      return {
        ...page,
        laboratorio: lab(run?.lastOk) || null,
        ultimaTentativa: attempt ? { em: attempt.measuredAt.toISOString(), ok: attempt.ok, erro: attempt.error || null } : null,
        proximaMedicao: nextAllowedDay(run?.lastOk),
        campo,
        campoMotivo: campo
          ? null
          : ga4
            ? "Sem eventos de Web Vitals desta página no GA4 nos últimos 28 dias"
            : "GA4 não configurado (GOOGLE_SERVICE_ACCOUNT_JSON e GA4_PROPERTY_ID)",
      };
    }),
  };
}

module.exports = {
  runPageSpeed,
  buildSaudeTecnica,
  trackedPages,
  resetWarning,
  BUDGET_MS,
  PSI_TIMEOUT_MS,
  MAX_PER_RUN,
  TOP_POSTS,
  WEEK_DAYS,
};
