const mongoose = require("mongoose");
const crypto = require("crypto");

const SubscriberSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    name: {
      type: String,
      trim: true,
    },
    categories: {
      type: [String],
      default: [],
    },
    // "member" recebe os envios exclusivos; "free" só as notificações de novos posts
    tier: {
      type: String,
      enum: ["free", "member"],
      default: "free",
    },
    memberSince: {
      type: Date,
      default: null,
    },
    // Públicos nomeados (AudienceList) em que a pessoa está
    lists: [{ type: mongoose.Schema.Types.ObjectId, ref: "AudienceList" }],
    // Anotação interna do admin (ex.: "pagou via Pix em 10/2026")
    notes: {
      type: String,
      trim: true,
      default: "",
    },
    status: {
      type: String,
      enum: ["active", "unsubscribed"],
      default: "active",
    },
    token: {
      type: String,
    },
    confirmedAt: {
      type: Date,
      default: Date.now,
    },
    unsubscribedAt: { type: Date, default: null },
    // Por onde saiu: "email" (link ou botão do Gmail), "painel" (admin a pedido) ou
    // "limpeza" (admin tirou e-mail inválido/inativo). null = antes deste campo existir.
    unsubscribeReason: { type: String, enum: ["email", "painel", "limpeza", null], default: null },
    // Dia (Brasília, AAAA-MM-DD) do último e-mail automático (aviso de post ou resumo).
    // Trava de 1 por dia: só envia quem consegue trocar este valor para hoje.
    lastAutoEmailDay: { type: String, default: null },
    // Envio cujo link de cancelamento foi usado
    unsubscribeCampaign: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign", default: null },

    // De onde veio a inscrição (formulário do blog). "manual" = cadastrado pelo admin.
    source: {
      location: { type: String, default: "" }, // home | post | manual | import
      list: { type: mongoose.Schema.Types.ObjectId, ref: "AudienceList", default: null }, // importação: lista de origem
      path: { type: String, default: "" }, // página do formulário
      post: { type: String, default: "" }, // slug, quando assinou num post
      landingPath: { type: String, default: "" }, // primeira página da visita
      referrer: { type: String, default: "" }, // domínio de origem da visita
      utmSource: { type: String, default: "" },
      utmMedium: { type: String, default: "" },
      utmCampaign: { type: String, default: "" },
      utmContent: { type: String, default: "" },
      utmTerm: { type: String, default: "" },
    },
  },
  { timestamps: true }
);

SubscriberSchema.index({ email: 1 });
SubscriberSchema.index({ token: 1 });
SubscriberSchema.index({ status: 1, tier: 1 });
SubscriberSchema.index({ createdAt: 1 });
// Cancelados no período (painel de métricas)
SubscriberSchema.index({ status: 1, unsubscribedAt: 1 });
SubscriberSchema.index({ lists: 1, status: 1 });

// Sem next(): o mongoose 9 tirou o callback dos ganchos
SubscriberSchema.pre("save", function () {
  if (!this.token) {
    this.token = crypto.randomBytes(32).toString("hex");
  }
});

module.exports = mongoose.model("Subscriber", SubscriberSchema);
