const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const connectDB = require("../config/db.config");
const LinkClick = require("../models/linkClick.model");
const redirect = require("../services/redirect.service");
const { SITE_URL } = require("../config/urls");

/**
 * Redirecionador de cliques do prospect0101 (docs/OPERACAO.md, "Redirecionador /r").
 *
 * Público:  GET /r/:token      → confere a assinatura, registra o clique e responde 302 ao destino
 *                                (já com as UTMs). Token inválido ou destino fora da lista: 302 para
 *                                o blog, sem registrar.
 * Privado:  GET /api/r/clicks  → o prospect0101 puxa os cliques (Bearer REDIRECT_PULL_TOKEN).
 */

// O mesmo link clicado em rajada (atualizar a página, robô) não enche o banco
const BURST_MAX = 20;
const BURST_WINDOW_MS = 10 * 60 * 1000;

function noIndex(res) {
  res.set({
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "no-store, private",
    "Referrer-Policy": "no-referrer",
  });
}

const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

const publicRouter = express.Router();

publicRouter.get("/:token", async (req, res) => {
  noIndex(res);
  const data = redirect.verifyToken(req.params.token);
  if (!data || !redirect.isAllowedDestination(data.d)) return res.redirect(302, SITE_URL);

  // Falha no registro nunca impede o visitante de chegar ao destino
  try {
    await connectDB();
    const recent = await LinkClick.countDocuments({
      tokenId: data.i,
      at: { $gte: new Date(Date.now() - BURST_WINDOW_MS) },
    });
    if (recent < BURST_MAX) {
      const userAgent = req.get("user-agent") || "";
      await LinkClick.create({
        tokenId: text(data.i, 40),
        empresaId: text(data.e, 40),
        cardId: text(data.c, 40),
        canal: text(data.k, 40),
        campanha: text(data.m, 120),
        destino: text(data.d, 2000),
        ...redirect.coarseUserAgent(userAgent),
        automated: redirect.isAutomatedClick(userAgent),
      });
    }
  } catch (err) {
    console.error("[REDIRECT] clique:", err.message);
  }
  res.redirect(302, data.d);
});

// "Authorization: Bearer <REDIRECT_PULL_TOKEN>". Sem a variável, a rota fica fechada.
function pullAuth(req, res, next) {
  const token = process.env.REDIRECT_PULL_TOKEN;
  if (!token) return res.status(503).json({ error: "REDIRECT_PULL_TOKEN não configurado" });
  const got = Buffer.from(String(req.headers.authorization || ""));
  const want = Buffer.from(`Bearer ${token}`);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return res.status(401).json({ error: "Não autorizado" });
  }
  next();
}

const pullRouter = express.Router();

pullRouter.get("/clicks", pullAuth, async (req, res, next) => {
  noIndex(res);
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 1000);
    const after = typeof req.query.after === "string" ? req.query.after : "";
    if (after && !mongoose.isValidObjectId(after)) return res.status(400).json({ error: "after inválido" });
    await connectDB();
    const docs = await LinkClick.find(after ? { _id: { $gt: after } } : {})
      .sort({ _id: 1 })
      .limit(limit)
      .lean();
    const clicks = docs.map((c) => ({
      id: c._id.toString(),
      tokenId: c.tokenId,
      empresaId: c.empresaId || null,
      cardId: c.cardId || null,
      canal: c.canal,
      campanha: c.campanha,
      destino: c.destino,
      browser: c.browser,
      device: c.device,
      automated: c.automated,
      at: c.at.toISOString(),
    }));
    res.json({ clicks, next: clicks.length === limit ? clicks[clicks.length - 1].id : null });
  } catch (err) {
    next(err);
  }
});

module.exports = { publicRouter, pullRouter };
