const mongoose = require("mongoose");

const AUDIENCE_TYPES = ["members", "all", "categories", "selected", "lists"];

const RecipientSchema = new mongoose.Schema(
  {
    subscriber: { type: mongoose.Schema.Types.ObjectId, ref: "Subscriber" },
    email: { type: String, required: true },
    status: {
      type: String,
      // skipped: limite de 1 e-mail automático por dia (já recebeu outro hoje)
      enum: ["pending", "sent", "failed", "skipped"],
      default: "pending",
    },
    error: String,
    sentAt: Date,

    // Engajamento (só em envios com rastreio): primeira vez e total
    openedAt: Date,
    opens: { type: Number, default: 0 },
    clickedAt: Date,
    clicks: { type: Number, default: 0 },
    unsubscribedAt: Date,
  },
  { _id: false }
);

const CampaignSchema = new mongoose.Schema(
  {
    subject: {
      type: String,
      required: [true, "O assunto é obrigatório"],
      trim: true,
    },
    // Texto curto que aparece ao lado do assunto na caixa de entrada
    preheader: { type: String, trim: true, default: "" },
    content: { type: String, default: "" },

    audience: {
      type: {
        type: String,
        enum: { values: AUDIENCE_TYPES, message: "Público inválido" },
        default: "members",
      },
      categories: { type: [String], default: [] },
      subscribers: [{ type: mongoose.Schema.Types.ObjectId, ref: "Subscriber" }],
      // Públicos nomeados (type "lists")
      lists: [{ type: mongoose.Schema.Types.ObjectId, ref: "AudienceList" }],
      // Vale para "all" e "categories": conteúdo que os membros já dominam
      excludeMembers: { type: Boolean, default: false },
    },

    // Post do blog que originou o conteúdo (opcional). Se estiver publicado
    // na hora do envio, o email ganha o botão "Ler no blog".
    post: { type: mongoose.Schema.Types.ObjectId, ref: "BlogPost", default: null },

    // "post-notification" = aviso automático de post novo; "digest" = resumo semanal
    kind: {
      type: String,
      enum: ["custom", "post-notification", "digest"],
      default: "custom",
    },

    // Resumo semanal: um por dia de envio ("resumo-AAAA-MM-DD"). Índice único =
    // trava contra a rotina rodar duas vezes ao mesmo tempo.
    digestKey: { type: String, default: undefined },

    status: {
      type: String,
      enum: ["draft", "sending", "sent"],
      default: "draft",
    },

    // Snapshot dos destinatários no momento do envio. Permite retomar o envio
    // em lotes (a API roda serverless e não pode enviar em background).
    recipients: { type: [RecipientSchema], default: [] },

    startedAt: Date,
    sentAt: Date,

    // Pixel de abertura e links rastreados. Envios anteriores ao rastreio
    // ficam sem taxas (não dá para saber quem abriu).
    tracking: { type: Boolean, default: false },
  },
  { timestamps: true }
);

CampaignSchema.index({ kind: 1, post: 1 });
CampaignSchema.index({ digestKey: 1 }, { unique: true, sparse: true });

// Busca "este email recebeu quais envios?"
CampaignSchema.index({ "recipients.email": 1 });

// Taxas sobre os entregues; null quando não há rastreio. Única conta, usada
// pelo documento (stats) e pela agregação do painel de métricas.
function withRates(counts, tracking) {
  const stats = { ...counts };
  const rate = (n) => (tracking && stats.sent > 0 ? n / stats.sent : null);
  stats.openRate = rate(stats.opened);
  stats.clickRate = rate(stats.clicked);
  stats.unsubscribeRate = rate(stats.unsubscribed);
  // CTOR: de quem abriu, quantos clicaram
  stats.clickToOpenRate = tracking && stats.opened > 0 ? stats.clicked / stats.opened : null;
  return stats;
}

CampaignSchema.methods.stats = function () {
  const counts = {
    total: this.recipients.length,
    pending: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    opened: 0,
    clicked: 0,
    unsubscribed: 0,
  };
  for (const r of this.recipients) {
    counts[r.status]++;
    if (r.openedAt) counts.opened++;
    if (r.clickedAt) counts.clicked++;
    if (r.unsubscribedAt) counts.unsubscribed++;
  }
  return withRates(counts, this.tracking);
};

/**
 * Envios com rastreio iniciados desde `since`, com as mesmas contas de stats()
 * feitas no banco: o array recipients (milhares de itens) nunca sai do Mongo.
 * Mais recente primeiro. Devolve { _id, subject, kind, status, startedAt, stats }.
 */
CampaignSchema.statics.trackedStatsSince = async function (since) {
  const countWhere = (cond) => ({
    $size: { $filter: { input: { $ifNull: ["$recipients", []] }, as: "r", cond } },
  });
  const hasDate = (field) => ({ $ne: [{ $ifNull: [`$$r.${field}`, null] }, null] });
  const rows = await this.aggregate([
    { $match: { tracking: true, startedAt: { $gte: since } } },
    { $sort: { startedAt: -1 } },
    {
      $project: {
        subject: 1,
        kind: 1,
        status: 1,
        startedAt: 1,
        tracking: 1,
        total: { $size: { $ifNull: ["$recipients", []] } },
        pending: countWhere({ $eq: ["$$r.status", "pending"] }),
        sent: countWhere({ $eq: ["$$r.status", "sent"] }),
        failed: countWhere({ $eq: ["$$r.status", "failed"] }),
        skipped: countWhere({ $eq: ["$$r.status", "skipped"] }),
        opened: countWhere(hasDate("openedAt")),
        clicked: countWhere(hasDate("clickedAt")),
        unsubscribed: countWhere(hasDate("unsubscribedAt")),
      },
    },
  ]);
  return rows.map(({ total, pending, sent, failed, skipped, opened, clicked, unsubscribed, tracking, ...c }) => ({
    ...c,
    stats: withRates({ total, pending, sent, failed, skipped, opened, clicked, unsubscribed }, tracking),
  }));
};

CampaignSchema.statics.AUDIENCE_TYPES = AUDIENCE_TYPES;

module.exports =
  mongoose.models.Campaign || mongoose.model("Campaign", CampaignSchema);
