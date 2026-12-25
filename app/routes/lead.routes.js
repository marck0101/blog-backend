const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const auth = require("../middlewares/auth.middleware");
const connectDB = require("../config/db.config");
const Lead = require("../models/lead.model");
const { LEAD_SOURCES } = require("../models/lead.model");
const CATEGORIES = require("../config/categories");
const limiter = require("../services/ratelimit.service");
const { subscribeEmail } = require("../services/subscription.service");
const { validate } = require("../validation/validate");
const { kitBody, adminListQuery } = require("../validation/leads.schemas");
const transporter = require("../config/mailer");
const escapeHtml = require("../utils/escapeHtml");
const { FRONTEND_URL } = require("../config/urls");

/**
 * Pedido de material gratuito vindo de fora do blog (seção 28 do SISTEMA.md).
 *
 * CORS próprio: o catálogo (servicos.marck0101.com.br) não entra em
 * app/config/origins.js, porque aquela lista também libera o painel na checagem
 * de CSRF. Esta rota é montada em app.js ANTES do CORS global, aceita só as
 * origens abaixo, sem credenciais (nada de Access-Control-Allow-Credentials) e
 * não lê cookie de sessão. Outras rotas continuam recusando o catálogo.
 */
const LEAD_ORIGINS = ["https://servicos.marck0101.com.br"];

const publicCors = cors({
  origin(origin, callback) {
    // Sem Origin (curl, servidor): mesma regra do CORS global
    if (!origin || LEAD_ORIGINS.includes(origin)) return callback(null, true);
    const err = new Error("Origem não permitida");
    err.status = 403;
    return callback(err);
  },
  credentials: false,
  methods: ["POST"],
  allowedHeaders: ["Content-Type"],
  maxAge: 600,
});

// Mesmo limite da inscrição na newsletter: 5 pedidos por IP a cada 30 min
const KIT_MAX = 5;
const KIT_WINDOW_MIN = 30;
const PAGE_SIZE = 20;

// Mesma resposta para tudo que passou (novo, repetido, robô na armadilha):
// a rota pública não revela quem já pediu nem quem assina.
const RECEIVED = { ok: true, message: "Pedido recebido. O kit já pode ser baixado." };

const KIT_PATH = "/produtos/planilha-inativos";

// R-LEAD-05: aviso para o Marcos, no mesmo padrão da caixinha (R-SUG-08).
// Só no primeiro pedido; falha no email não perde o lead.
async function notifyAdmin(lead) {
  const to = process.env.ADMIN_EMAIL || process.env.GMAIL_USER;
  if (!to || !process.env.GMAIL_USER) return;
  try {
    await transporter.sendMail({
      from: process.env.GMAIL_USER,
      to,
      subject: `Novo pedido: Kit clientes inativos`,
      html: `<p><strong>${escapeHtml(lead.name || "Sem nome")}</strong> (${escapeHtml(lead.email)}) baixou o Kit clientes inativos no catálogo.</p>
<p>Newsletter: ${lead.newsletter ? "pediu para receber" : "não pediu"}.</p>
<p><a href="${FRONTEND_URL}/admin">Abrir o painel</a></p>`,
    });
  } catch (err) {
    console.error("[LEADS] aviso por email:", err.message);
  }
}

// Grava ou atualiza o pedido (um por email e material). Devolve { lead, isNew }.
async function upsertLead({ leadSource, email, name, source }) {
  const now = new Date();
  const run = () =>
    Lead.findOneAndUpdate(
      { leadSource, email: email.toLowerCase().trim() },
      {
        $setOnInsert: { kind: "material", source: source || {} },
        $set: { lastRequestAt: now, ...(name ? { name } : {}) },
        $inc: { requests: 1 },
      },
      { upsert: true, returnDocument: "after", includeResultMetadata: true, setDefaultsOnInsert: true }
    );
  let result;
  try {
    result = await run();
  } catch (err) {
    // Dois pedidos simultâneos do mesmo email: o perdedor repete e soma no que venceu
    if (err.code !== 11000) throw err;
    result = await run();
  }
  return { lead: result.value, isNew: !result.lastErrorObject?.updatedExisting };
}

/* ================= PÚBLICO (catálogo) ================= */

const publicRouter = express.Router();
publicRouter.use(publicCors);

publicRouter.post("/kit-inativos", validate({ body: kitBody }), async (req, res, next) => {
  try {
    await connectDB();

    const wait = await limiter.consume("lead", req, KIT_MAX, KIT_WINDOW_MIN);
    if (wait) return limiter.tooMany(res, wait);

    const { email, name, newsletter, source, website } = req.body;

    // Armadilha preenchida: responde como sucesso e não guarda nada
    if (website) return res.status(201).json(RECEIVED);

    const leadSource = "planilha-inativos";
    // location é sempre a do material (não vem do navegador)
    const { location, post, ...origin } = source || {};
    const leadOrigin = { ...origin, path: origin.path || KIT_PATH };

    const { lead, isNew } = await upsertLead({ leadSource, email, name, source: leadOrigin });

    // R-LEAD-03: newsletter só com a caixa marcada, pelas regras da inscrição
    // (R-SUB-02/03: quem já assina não é alterado; quem cancelou volta).
    if (newsletter === true) {
      const subscriber = await subscribeEmail({
        email,
        name,
        categories: CATEGORIES.SLUGS,
        source: { ...leadOrigin, location: leadSource },
      });
      lead.newsletter = true;
      lead.subscriber = subscriber._id;
      await lead.save();
    }

    if (isNew) await notifyAdmin(lead);
    res.status(201).json(RECEIVED);
  } catch (err) {
    next(err);
  }
});

/* ================= PAINEL ================= */

const adminRouter = express.Router();
adminRouter.use(auth);

// ?leadSource=planilha-inativos&page=1 (sem leadSource: todos)
adminRouter.get("/", validate({ query: adminListQuery }), async (req, res, next) => {
  try {
    await connectDB();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const filter = LEAD_SOURCES.includes(req.query.leadSource) ? { leadSource: req.query.leadSource } : {};

    const [leads, total, bySource] = await Promise.all([
      Lead.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate("subscriber", "status")
        .lean(),
      Lead.countDocuments(filter),
      Lead.aggregate([{ $group: { _id: "$leadSource", count: { $sum: 1 }, newsletter: { $sum: { $cond: ["$newsletter", 1, 0] } } } }]),
    ]);

    res.json({
      leads,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      counts: Object.fromEntries(
        LEAD_SOURCES.map((s) => {
          const row = bySource.find((c) => c._id === s);
          return [s, { total: row?.count || 0, newsletter: row?.newsletter || 0 }];
        })
      ),
    });
  } catch (err) {
    next(err);
  }
});

// R-LEAD-06: excluir é definitivo (pedido de exclusão da LGPD). A inscrição na
// newsletter, se a pessoa pediu, continua: sai pelo link do email ou em Assinantes.
adminRouter.delete("/:id", async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Pedido não encontrado" });
    await connectDB();
    const removed = await Lead.findByIdAndDelete(req.params.id);
    if (!removed) return res.status(404).json({ error: "Pedido não encontrado" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = { publicRouter, adminRouter, LEAD_ORIGINS };
