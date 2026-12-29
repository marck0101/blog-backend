const crypto = require("crypto");
const express = require("express");
const connectDB = require("../config/db.config");
const BlogPost = require("../models/blogpost.model");
const Subscriber = require("../models/subscriber.model");

/**
 * Totais agregados do blog para o Dashboard-GH (docs/OPERACAO.md, "Totais para o Dashboard-GH").
 *
 * Privado: GET /api/stats/summary → Bearer STATS_PULL_TOKEN. Sem a variável, a rota fica fechada (503).
 * Só contagens e datas: nunca e-mail, nome, IP, id de inscrito nem título de post.
 */

const DIA_MS = 86400000;

// "Authorization: Bearer <STATS_PULL_TOKEN>". Mesmo desenho do pull de cliques (redirect.routes.js).
function statsAuth(req, res, next) {
  const token = process.env.STATS_PULL_TOKEN;
  if (!token) return res.status(503).json({ error: "STATS_PULL_TOKEN não configurado" });
  const got = Buffer.from(String(req.headers.authorization || ""));
  const want = Buffer.from(`Bearer ${token}`);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return res.status(401).json({ error: "Não autorizado" });
  }
  next();
}

const iso = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null);

// Origem vazia (inscrições antes do campo existir) vira "sem_registro"
const origem = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : "sem_registro");

const router = express.Router();

router.get("/summary", statsAuth, async (req, res, next) => {
  res.set({
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "no-store, private",
    "Referrer-Policy": "no-referrer",
  });
  try {
    await connectDB();
    const agora = Date.now();
    const desde7 = new Date(agora - 7 * DIA_MS);
    const desde30 = new Date(agora - 30 * DIA_MS);
    // Cancelados antes de existir unsubscribedAt: vale a última alteração (mesma regra de /api/metrics/overview)
    const cancelados30 = {
      status: "unsubscribed",
      $or: [{ unsubscribedAt: { $gte: desde30 } }, { unsubscribedAt: null, updatedAt: { $gte: desde30 } }],
    };

    const [publicados, agendados, rascunhos, ultimo, proximo, ativos, novos7, novos30, cancelados, porOrigem] =
      await Promise.all([
        BlogPost.countDocuments({ status: "published" }),
        BlogPost.countDocuments({ status: "planned" }),
        BlogPost.countDocuments({ status: "draft" }),
        BlogPost.findOne({ status: "published", publishedAt: { $ne: null } }, "publishedAt")
          .sort({ publishedAt: -1 })
          .lean(),
        BlogPost.findOne({ status: "planned", plannedAt: { $ne: null } }, "plannedAt").sort({ plannedAt: 1 }).lean(),
        Subscriber.countDocuments({ status: "active" }),
        Subscriber.countDocuments({ createdAt: { $gte: desde7 } }),
        Subscriber.countDocuments({ createdAt: { $gte: desde30 } }),
        Subscriber.countDocuments(cancelados30),
        Subscriber.aggregate([
          { $match: { createdAt: { $gte: desde30 } } },
          { $group: { _id: "$source.location", n: { $sum: 1 } } },
        ]),
      ]);

    const por_origem_30d = {};
    for (const g of porOrigem) {
      const k = origem(g._id);
      por_origem_30d[k] = (por_origem_30d[k] || 0) + g.n;
    }

    res.json({
      gerado_em: new Date(agora).toISOString(),
      posts: {
        publicados,
        agendados,
        rascunhos,
        ultimo_publicado_em: iso(ultimo?.publishedAt),
        proximo_agendado_em: iso(proximo?.plannedAt),
      },
      inscritos: { ativos, novos_7d: novos7, novos_30d: novos30, cancelados_30d: cancelados, por_origem_30d },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
