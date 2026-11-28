const mongoose = require("mongoose");
const { pickSort } = require("../utils/listSort");
const connectDB = require("../config/db.config");
const Campaign = require("../models/campaign.model");
const User = require("../models/user.model");
const Subscriber = require("../models/subscriber.model");
const campaignService = require("../services/campaign.service");
const audit = require("../services/audit.service");
const { SITE_URL } = require("../config/urls");
const { audienceLabel, campaignStatusKey } = require("../utils/campaignRules");
const { calendarRange } = require("../utils/calendarRange");
const { sanitizeHtml } = require("../utils/sanitizeHtml");
const { categoriesError, isEmail, isIdList } = require("../utils/validators");

/**
 * Público de um envio: vindo do painel (ids em texto) ou já salvo (ids como
 * ObjectId, na hora de enviar). Devolve a mensagem de erro ou null.
 */
function validateAudience(audience) {
  if (!audience) return null;
  if (typeof audience !== "object" || !Campaign.AUDIENCE_TYPES.includes(audience.type)) {
    return "Público inválido";
  }

  // As três listas são sempre conferidas, mesmo fora do tipo escolhido:
  // objeto no lugar de lista viraria operador do MongoDB
  const { type, categories = [], subscribers = [], lists = [] } = audience;
  if (!isIdList(subscribers)) return "Assinante inválido";
  if (!isIdList(lists)) return "Público inválido";
  const categoryError = categoriesError(categories);
  if (categoryError) return categoryError;

  if (type === "categories" && !categories.length) return "Selecione pelo menos 1 categoria";
  if (type === "selected" && !subscribers.length) return "Selecione pelo menos 1 assinante";
  if (type === "lists" && !lists.length) return "Selecione pelo menos 1 público";
  return null;
}

// Email de teste: o informado ou, sem ele, o do admin logado. null se inválido.
async function testRecipient(req, informed) {
  const email = informed || (await User.findById(req.userId, "email").lean())?.email;
  return isEmail(email) ? email : null;
}

// Sem credenciais o nodemailer falha com "Missing credentials for PLAIN" em
// cada destinatário; melhor recusar antes de marcar todo mundo como falha.
function mailerNotConfigured(res) {
  if (campaignService.isMailerConfigured()) return false;
  res.status(503).json({
    error: "Envio de email não configurado no servidor: defina GMAIL_USER e GMAIL_APP_PASSWORD",
  });
  return true;
}

/**
 * Corpo já validado (validation/campaigns.schemas.js) → dados do envio:
 * HTML limpo (SEC-01) e "" no post = sem post ligado.
 */
function campaignInput(body) {
  const data = { ...body };
  if (data.content !== undefined) data.content = sanitizeHtml(data.content);
  if (data.post === "") data.post = null;
  return data;
}

function serialize(campaign, { withRecipients = false } = {}) {
  const obj = campaign.toObject();
  obj.stats = campaign.stats();
  // O painel só exibe: situação e rótulo do público vêm calculados (DUP-05)
  obj.statusKey = campaignStatusKey(campaign.status, obj.stats);
  obj.audienceLabel = audienceLabel(obj.audience);
  if (!withRecipients) delete obj.recipients;
  return obj;
}

// Situação como aparece na tela (regra em utils/campaignRules.js)
const statusKey = (campaign) => campaignStatusKey(campaign.status, campaign.stats());

async function findDraft(id, res) {
  const campaign = await Campaign.findById(id);
  if (!campaign) {
    res.status(404).json({ error: "Envio não encontrado" });
    return null;
  }
  if (campaign.status !== "draft") {
    res.status(409).json({ error: "Este envio já foi iniciado e não pode ser alterado" });
    return null;
  }
  return campaign;
}

exports.findAll = async (req, res, next) => {
  try {
    await connectDB();

    // ?post= envios ligados a um post (ex.: o aviso automático dele); formato
    // conferido pelo esquema (listQuery)

    // ?email= filtra envios que tiveram esse destinatário (busca parcial)
    const email = req.query.email?.trim().toLowerCase();
    const emailRe = email
      ? new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
      : null;
    const filter = emailRe ? { "recipients.email": emailRe } : {};
    if (req.query.post) filter.post = req.query.post;

    if (req.query.kind === "custom") filter.kind = { $ne: "post-notification" };
    else if (req.query.kind === "post-notification") filter.kind = "post-notification";

    const campaigns = await Campaign.find(filter).sort({ createdAt: -1 });

    const toJson = (c) => {
      const obj = serialize(c);
      obj.audienceSize = c.audience?.subscribers?.length ?? 0;
      if (emailRe) {
        obj.matches = c.recipients
          .filter((r) => emailRe.test(r.email))
          .map(({ email, status, sentAt, error }) => ({ email, status, sentAt, error }));
      }
      return obj;
    };

    // Sem ?page= mantém a resposta antiga (array completo), usada pelo editor de post
    if (!req.query.page) return res.json(campaigns.map(toJson));

    // ?sort=: pela data que a tela mostra (envio, início ou última edição),
    // assunto A-Z ou tamanho do público. Padrão: mais recente primeiro.
    const activity = (c) => (c.sentAt || c.startedAt || c.updatedAt || c.createdAt).getTime();
    const bySubject = new Intl.Collator("pt", { sensitivity: "base" });
    const size = (c) => c.recipients?.length || c.audience?.subscribers?.length || 0;
    const STATUS_ORDER = ["sending", "failed", "partial", "draft", "sent"];
    // stats() percorre os destinatários: calcula uma vez por envio
    const sentCache = new Map();
    const sentOf = (c) => {
      if (!sentCache.has(c)) sentCache.set(c, c.stats().sent);
      return sentCache.get(c);
    };
    const statusRank = (c) => {
      const i = STATUS_ORDER.indexOf(statusKey(c));
      return i === -1 ? STATUS_ORDER.length : i;
    };
    const sorters = {
      recent: (a, b) => activity(b) - activity(a),
      oldest: (a, b) => activity(a) - activity(b),
      subject: (a, b) => bySubject.compare(a.subject || "", b.subject || "") || activity(b) - activity(a),
      subject_desc: (a, b) => bySubject.compare(b.subject || "", a.subject || "") || activity(b) - activity(a),
      audience: (a, b) => size(b) - size(a) || activity(b) - activity(a),
      audience_small: (a, b) => size(a) - size(b) || activity(b) - activity(a),
      // Status: o que precisa de atenção primeiro (enviando, falhou, parcial), depois rascunho e enviados
      status: (a, b) => statusRank(a) - statusRank(b) || activity(b) - activity(a),
      status_desc: (a, b) => statusRank(b) - statusRank(a) || activity(b) - activity(a),
      // Entrega: quantos receberam
      delivered: (a, b) => sentOf(b) - sentOf(a) || activity(b) - activity(a),
      delivered_low: (a, b) => sentOf(a) - sentOf(b) || activity(b) - activity(a),
    };
    let list = campaigns.sort(sorters[pickSort(sorters, req.query.sort)]);

    const status = req.query.status;
    if (status && status !== "all") list = list.filter((c) => statusKey(c) === status);

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const total = list.length;

    res.json({
      campaigns: list.slice((page - 1) * limit, page * limit).map(toJson),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    next(err);
  }
};

// Envios do mês para o calendário: data = envio, início do envio ou última edição (rascunho)
exports.calendar = async (req, res, next) => {
  try {
    await connectDB();

    const { start, end } = calendarRange(req.query);

    const campaigns = await Campaign.find({
      $or: [
        { sentAt: { $gte: start, $lte: end } },
        { status: "sending", startedAt: { $gte: start, $lte: end } },
        { status: "draft", updatedAt: { $gte: start, $lte: end } },
      ],
    }).sort({ createdAt: 1 });

    res.json(
      campaigns.map((c) => ({
        _id: c._id,
        subject: c.subject,
        kind: c.kind,
        status: c.status,
        date: c.sentAt || c.startedAt || c.updatedAt,
        stats: c.stats(),
        statusKey: statusKey(c),
      }))
    );
  } catch (err) {
    next(err);
  }
};

exports.findOne = async (req, res, next) => {
  try {
    await connectDB();
    const campaign = await Campaign.findById(req.params.id)
      .populate("audience.subscribers", "name email tier")
      .populate("post", "title slug status published")
      .populate("recipients.subscriber", "name tier");
    if (!campaign) return res.status(404).json({ error: "Envio não encontrado" });
    res.json(serialize(campaign, { withRecipients: true }));
  } catch (err) {
    next(err);
  }
};

exports.create = async (req, res, next) => {
  try {
    await connectDB();
    const data = campaignInput(req.body);
    const audienceError = validateAudience(data.audience);
    if (audienceError) return res.status(422).json({ error: audienceError });

    const campaign = await Campaign.create(data);
    res.status(201).json(serialize(campaign));
  } catch (err) {
    next(err);
  }
};

exports.update = async (req, res, next) => {
  try {
    await connectDB();
    const campaign = await findDraft(req.params.id, res);
    if (!campaign) return;

    const data = campaignInput(req.body);
    const audienceError = validateAudience(data.audience);
    if (audienceError) return res.status(422).json({ error: audienceError });

    campaign.set(data);
    await campaign.save();
    res.json(serialize(campaign));
  } catch (err) {
    next(err);
  }
};

exports.remove = async (req, res, next) => {
  try {
    await connectDB();
    const campaign = await findDraft(req.params.id, res);
    if (!campaign) return;

    await campaign.deleteOne();
    res.json({ message: "Rascunho removido" });
  } catch (err) {
    next(err);
  }
};

exports.audienceCount = async (req, res, next) => {
  try {
    await connectDB();
    const audienceError = validateAudience(req.body.audience);
    if (audienceError) return res.json({ count: 0, sample: [] });

    res.json(await campaignService.previewAudience(req.body.audience));
  } catch (err) {
    next(err);
  }
};

exports.sendTest = async (req, res, next) => {
  try {
    if (mailerNotConfigured(res)) return;
    await connectDB();
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ error: "Envio não encontrado" });

    const email = await testRecipient(req, req.body.email);
    if (!email) return res.status(422).json({ error: "Email de teste inválido" });

    await campaignService.sendTest(campaign, email);
    res.json({ message: `Teste enviado para ${email}` });
  } catch (err) {
    next(err);
  }
};

/**
 * Teste do email preparado no editor de post, antes de salvar/publicar.
 * Recebe os campos do post como estão na tela.
 */
exports.sendPostTest = async (req, res, next) => {
  try {
    if (mailerNotConfigured(res)) return;
    await connectDB();

    const { post = {}, email: rawEmail } = req.body;
    if (!post.title?.trim()) {
      return res.status(422).json({ error: "Preencha o título do post antes de testar" });
    }

    const email = await testRecipient(req, rawEmail);
    if (!email) return res.status(422).json({ error: "Email de teste inválido" });

    const campaign = campaignService.campaignFromPost({
      ...post,
      _id: mongoose.isValidObjectId(post._id) ? post._id : undefined,
    });
    // Mostra o botão mesmo antes de publicar, para conferir o visual final
    const postUrl = post.slug ? `${SITE_URL}/blog/${post.slug}` : null;

    await campaignService.sendTest(campaign, email, postUrl);
    res.json({ message: `Teste enviado para ${email}` });
  } catch (err) {
    next(err);
  }
};

// Envia um lote. O painel chama de novo enquanto stats.pending > 0.
exports.send = async (req, res, next) => {
  try {
    if (mailerNotConfigured(res)) return;
    await connectDB();
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ error: "Envio não encontrado" });
    if (campaign.status === "sent") {
      return res.json(serialize(campaign, { withRecipients: true }));
    }

    let startedNow = null;
    if (campaign.status === "draft") {
      if (!campaign.subject?.trim() || !campaign.content?.trim()) {
        return res.status(422).json({ error: "Preencha assunto e conteúdo antes de enviar" });
      }
      const audienceError = validateAudience(campaign.audience);
      if (audienceError) return res.status(422).json({ error: audienceError });

      const count = await campaignService.countAudience(campaign.audience);
      if (count === 0) {
        return res.status(422).json({ error: "Nenhum assinante ativo neste público" });
      }
      startedNow = count;
    }

    // Só o 1º lote conta: o painel chama /send de novo a cada lote
    if (startedNow !== null) await audit.record(req, "campaign.send", { type: "campaign", id: campaign._id, label: campaign.subject }, { audienceSize: startedNow });
    await campaignService.processCampaign(campaign);
    res.json(serialize(campaign, { withRecipients: true }));
  } catch (err) {
    next(err);
  }
};

/**
 * Cria um novo rascunho a partir de um envio existente.
 * mode "copy"        → mesmo público do original
 * mode "new-members" → só membros ativos que ainda não receberam o original
 */
exports.duplicate = async (req, res, next) => {
  try {
    await connectDB();
    const original = await Campaign.findById(req.params.id);
    if (!original) return res.status(404).json({ error: "Envio não encontrado" });

    const { mode = "copy" } = req.body;
    let audience = original.audience.toObject();

    if (mode === "new-members") {
      const received = original.recipients
        .filter((r) => r.status === "sent")
        .map((r) => r.subscriber);

      const members = await Subscriber.find(
        { status: "active", tier: "member", _id: { $nin: received } },
        "_id"
      );
      if (members.length === 0) {
        return res.status(422).json({ error: "Todos os membros ativos já receberam este conteúdo" });
      }
      audience = {
        type: "selected",
        categories: [],
        subscribers: members.map((m) => m._id),
        excludeMembers: false,
      };
    }

    const copy = await Campaign.create({
      subject: original.subject,
      preheader: original.preheader,
      content: original.content,
      post: original.post,
      audience,
    });
    res.status(201).json(serialize(copy));
  } catch (err) {
    next(err);
  }
};

// Volta as falhas para "pendente"; o painel então chama /send em lotes
exports.retryFailed = async (req, res, next) => {
  try {
    if (mailerNotConfigured(res)) return;
    await connectDB();
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ error: "Envio não encontrado" });
    if (campaign.status === "draft") {
      return res.status(409).json({ error: "Este envio ainda não foi iniciado" });
    }

    const failed = campaign.recipients.filter((r) => r.status === "failed");
    if (failed.length === 0) {
      return res.status(422).json({ error: "Não há falhas para reenviar" });
    }

    for (const r of failed) {
      r.status = "pending";
      r.error = undefined;
    }
    campaign.status = "sending";
    campaign.sentAt = undefined;
    campaign.markModified("recipients");
    await campaign.save();
    await audit.record(req, "campaign.retry", { type: "campaign", id: campaign._id, label: campaign.subject }, { failed: failed.length });

    res.json(serialize(campaign, { withRecipients: true }));
  } catch (err) {
    next(err);
  }
};
