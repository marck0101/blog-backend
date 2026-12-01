const express = require("express");
const router = express.Router();
const auth = require("../middlewares/auth.middleware");
const connectDB = require("../config/db.config");
const BlogPost = require("../models/blogpost.model");
const Subscriber = require("../models/subscriber.model");
const SearchQuery = require("../models/searchquery.model");
const { isMeaningfulSearch } = require("../utils/sanitize");
const { monthRange } = require("../utils/dates");
const { unsentPostNotices } = require("../services/campaign.service");
const Season = require("../models/season.model");
const { buildContentMap } = require("../services/contentMap.service");
const { buildPerformance, buildQuaseLa, buildNewsletterFunnel, PERIODS } = require("../services/performance.service");
const { settings: googleSettings } = require("../services/google/collect");
const { buildSaudeTecnica } = require("../services/technicalHealth.service");

const DAY = 24 * 60 * 60 * 1000;
// Rascunho sem mexer há mais que isso aparece como "parado" no dashboard
const STALE_DRAFT_DAYS = 30;

// Mapa de conteúdo: posts, tags e seasons ligados, com o diagnóstico de links
// (órfãos, quebrados, tags soltas). Lê o texto de todos os posts: só no painel.
router.get("/content-map", auth, async (req, res, next) => {
  try {
    await connectDB();
    const [posts, seasons] = await Promise.all([
      BlogPost.find({})
        .select("title slug previousSlugs status published category tags relatedPosts season content views deletedAt")
        .lean(),
      Season.find({}).select("slug title").lean(),
    ]);
    res.set("Cache-Control", "no-store");
    res.json(buildContentMap({ posts, seasons }));
  } catch (err) {
    next(err);
  }
});

router.get("/stats", auth, async (req, res, next) => {
  try {
    await connectDB();

    // Comparação com o mês anterior (meses do calendário, em Brasília)
    const { start: monthStart } = monthRange();
    const { start: prevMonthStart } = monthRange(new Date(), -1);
    const staleBefore = new Date(Date.now() - STALE_DRAFT_DAYS * DAY);

    const [
      publishedThisMonth,
      publishedLastMonth,
      subscribersThisMonth,
      subscribersLastMonth,
      staleDrafts,
    ] = await Promise.all([
      BlogPost.countDocuments({ published: true, deletedAt: null, publishedAt: { $gte: monthStart } }),
      BlogPost.countDocuments({ published: true, deletedAt: null, publishedAt: { $gte: prevMonthStart, $lt: monthStart } }),
      Subscriber.countDocuments({ createdAt: { $gte: monthStart } }),
      Subscriber.countDocuments({ createdAt: { $gte: prevMonthStart, $lt: monthStart } }),
      BlogPost.countDocuments({ status: "draft", deletedAt: null, updatedAt: { $lt: staleBefore } }),
    ]);

    const [totalPosts, published, drafts, planned, deleted, lastPostArr, totalSubscribers, activeSubscribers, notices] = await Promise.all([
      BlogPost.countDocuments({ deletedAt: null }),
      BlogPost.countDocuments({ published: true, deletedAt: null }),
      // Agendado também tem published false: conta separado do rascunho
      BlogPost.countDocuments({ published: false, status: { $ne: "planned" }, deletedAt: null }),
      BlogPost.countDocuments({ published: false, status: "planned", deletedAt: null }),
      BlogPost.countDocuments({ deletedAt: { $ne: null } }),
      BlogPost.find({ published: true, deletedAt: null })
        .sort({ publishedAt: -1 })
        .limit(1)
        .select("title publishedAt slug"),
      Subscriber.countDocuments({}),
      Subscriber.countDocuments({ status: "active" }),
      unsentPostNotices(),
    ]);

    res.json({
      totalPosts,
      published,
      drafts,
      planned,
      deleted,
      staleDrafts,
      staleDraftDays: STALE_DRAFT_DAYS,
      publishedThisMonth,
      publishedLastMonth,
      subscribersThisMonth,
      subscribersLastMonth,
      lastPost: lastPostArr[0] || null,
      totalSubscribers,
      activeSubscribers,
      // Avisos de post publicado que não saíram (BIZ-03): enviar pelo painel
      unsentNotices: notices.map((c) => ({ _id: c._id, postTitle: c.post.title })),
    });
  } catch (err) {
    next(err);
  }
});

/** ?days=30|90|365 (padrão 30); null quando inválido */
function periodDays(query) {
  const days = query.days === undefined ? 30 : Number(query.days);
  return PERIODS.includes(days) ? days : null;
}

// Desempenho (GA4 + Search Console + leituras internas), lido do banco: o painel nunca chama o Google
router.get("/performance", auth, async (req, res, next) => {
  try {
    const days = periodDays(req.query);
    if (!days) {
      return res.status(400).json({ error: "days deve ser 30, 90 ou 365" });
    }
    await connectDB();
    res.set("Cache-Control", "no-store");
    res.json(await buildPerformance(days));
  } catch (err) {
    next(err);
  }
});

// "Quase lá no Google" (PERF-04): buscas na posição 4–20 dos últimos 28 dias, com o post.
// `configurado: false` = sem credencial (o painel mostra "Google ainda não configurado").
router.get("/performance/quase-la", auth, async (req, res, next) => {
  try {
    await connectDB();
    res.set("Cache-Control", "no-store");
    res.json({ configurado: Boolean(googleSettings()), ...(await buildQuaseLa()) });
  } catch (err) {
    next(err);
  }
});

// Funil da newsletter (PERF-04): eventos do GA4 × assinaturas novas do banco no período
router.get("/performance/funil-newsletter", auth, async (req, res, next) => {
  try {
    const days = periodDays(req.query);
    if (!days) {
      return res.status(400).json({ error: "days deve ser 30, 90 ou 365" });
    }
    await connectDB();
    res.set("Cache-Control", "no-store");
    res.json({ configurado: Boolean(googleSettings()), ...(await buildNewsletterFunnel(days)) });
  } catch (err) {
    next(err);
  }
});

// Saúde técnica (PERF-05): última nota do PageSpeed (celular, laboratório) da home e dos
// 5 posts mais vistos, com a data da medição, ao lado da média de campo do GA4. Só banco.
router.get("/performance/saude-tecnica", auth, async (req, res, next) => {
  try {
    await connectDB();
    res.set("Cache-Control", "no-store");
    res.json(await buildSaudeTecnica());
  } catch (err) {
    next(err);
  }
});

router.get("/content-performance", auth, async (req, res, next) => {
  try {
    await connectDB();

    const days = Math.min(365, Math.max(1, parseInt(req.query.days) || 30));
    const since = new Date(Date.now() - days * DAY);

    const [topPosts, topSearchTerms] = await Promise.all([
      BlogPost.find({ published: true, deletedAt: null })
        .sort({ views: -1 })
        .limit(10)
        .select("title slug category views publishedAt"),

      SearchQuery.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: "$term", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 60 },
        { $project: { _id: 0, term: "$_id", count: 1 } },
      ]),
    ]);

    // Termos antigos gravados antes do filtro (sondagens de ReDoS etc.) não aparecem
    res.json({ days, topPosts, topSearchTerms: topSearchTerms.filter((t) => isMeaningfulSearch(t.term)).slice(0, 15) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
