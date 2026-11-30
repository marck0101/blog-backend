const express = require("express");
const auth = require("../middlewares/auth.middleware");
const connectDB = require("../config/db.config");
const Poll = require("../models/poll.model");
const limiter = require("../services/ratelimit.service");
const audit = require("../services/audit.service");
const { clientIp } = require("../utils/sanitize");
const { readFeatures } = require("./settings.routes");
const { validate } = require("../validation/validate");
const { createBody, updateBody, voteBody, idParams } = require("../validation/polls.schemas");

const router = express.Router();

// R-POLL-03: 5 votos por IP a cada 10 minutos, somando todas as enquetes
const VOTE_MAX = 5;
const VOTE_WINDOW_MIN = 10;
// R-POLL-02: abaixo disso a % não aparece ("100%" com 1 voto engana)
const MIN_TOTAL_FOR_PERCENT = 20;

const totalOf = (poll) => poll.options.reduce((sum, o) => sum + o.count, 0);

function percentagesOf(poll) {
  const total = totalOf(poll);
  if (total < MIN_TOTAL_FOR_PERCENT) return null;
  return Object.fromEntries(poll.options.map((o) => [o.id, Math.round((o.count / total) * 100)]));
}

// Resposta pública: pergunta, opções (sem contagem), total e % quando já pode mostrar
const publicView = (poll) => ({
  key: poll.key,
  question: poll.question,
  options: poll.options.map(({ id, label }) => ({ id, label })),
  total: totalOf(poll),
  percentages: percentagesOf(poll),
});

// Painel: tudo, inclusive a contagem de cada opção
function adminView(poll) {
  const total = totalOf(poll);
  return {
    _id: poll._id,
    key: poll.key,
    question: poll.question,
    active: poll.active,
    options: poll.options.map((o) => ({ id: o.id, label: o.label, count: o.count, percent: total ? Math.round((o.count / total) * 100) : 0 })),
    total,
    createdAt: poll.createdAt,
    updatedAt: poll.updatedAt,
  };
}

// R-POLL-03: o limite usa o IP só como HMAC curto (o mesmo do registro de ações),
// com validade na própria janela. O voto em si nunca recebe IP.
function hashedReq(req) {
  return { headers: { "x-real-ip": audit.hashIp(clientIp(req)) } };
}

/* ================= PAINEL (antes de /:key, que é público) ================= */

router.get("/admin", auth, async (req, res, next) => {
  try {
    await connectDB();
    const polls = await Poll.find().sort({ createdAt: -1 }).lean();
    res.json({ polls: polls.map(adminView), minTotalForPercent: MIN_TOTAL_FOR_PERCENT });
  } catch (err) {
    next(err);
  }
});

router.post("/admin", auth, validate({ body: createBody }), async (req, res, next) => {
  try {
    await connectDB();
    const { key, question, options, active } = req.body;
    const poll = await Poll.create({
      key,
      question,
      active: active !== false,
      options: options.map((label, i) => ({ id: Poll.OPTION_IDS[i], label, count: 0 })),
    });
    await audit.record(req, "poll.create", { type: "poll", id: poll._id, label: poll.key });
    res.status(201).json(adminView(poll.toObject()));
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/:id", auth, validate({ params: idParams, body: updateBody }), async (req, res, next) => {
  try {
    await connectDB();
    const poll = await Poll.findById(req.params.id);
    if (!poll) return res.status(404).json({ error: "Enquete não encontrada" });
    const { question, options, active } = req.body;

    if (options !== undefined) {
      if (options.length !== poll.options.length) {
        return res.status(422).json({ error: "Não dá para mudar a quantidade de opções: os votos seguem a posição" });
      }
      poll.options.forEach((o, i) => {
        o.label = options[i];
      });
    }
    if (question !== undefined) poll.question = question;
    if (active !== undefined) poll.active = active;
    await poll.save();

    await audit.record(req, "poll.update", { type: "poll", id: poll._id, label: poll.key }, { active: poll.active });
    res.json(adminView(poll.toObject()));
  } catch (err) {
    next(err);
  }
});

router.delete("/admin/:id", auth, validate({ params: idParams }), async (req, res, next) => {
  try {
    await connectDB();
    const removed = await Poll.findByIdAndDelete(req.params.id);
    if (!removed) return res.status(404).json({ error: "Enquete não encontrada" });
    await audit.record(req, "poll.delete", { type: "poll", id: removed._id, label: removed.key });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ================= PÚBLICO ================= */

router.get("/:key", async (req, res, next) => {
  try {
    await connectDB();
    const features = await readFeatures();
    const poll = features.polls === false ? null : await Poll.findOne({ key: req.params.key, active: true }).lean();
    if (!poll) return res.status(404).json({ error: "Enquete não encontrada" });
    res.set("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=120");
    res.json(publicView(poll));
  } catch (err) {
    next(err);
  }
});

router.post("/:key/vote", validate({ body: voteBody }), async (req, res, next) => {
  try {
    await connectDB();
    const features = await readFeatures();
    if (features.polls === false) return res.status(404).json({ error: "Enquete não encontrada" });

    const limitReq = hashedReq(req);
    const wait = await limiter.blockedFor("poll", limitReq, VOTE_MAX);
    if (wait) return limiter.tooMany(res, wait);
    await limiter.hit("poll", limitReq, VOTE_WINDOW_MIN);

    // R-POLL-01: só soma 1 na opção. Atômico: votos simultâneos não se perdem.
    const poll = await Poll.findOneAndUpdate(
      { key: req.params.key, active: true, "options.id": req.body.optionId },
      { $inc: { "options.$.count": 1 } },
      { returnDocument: "after" }
    ).lean();

    if (!poll) {
      const exists = await Poll.exists({ key: req.params.key, active: true });
      if (!exists) return res.status(404).json({ error: "Enquete não encontrada" });
      return res.status(422).json({ error: "Opção inválida" });
    }
    res.set("Cache-Control", "no-store");
    res.status(201).json({ ...publicView(poll), voted: req.body.optionId });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
