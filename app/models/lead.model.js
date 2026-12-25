const mongoose = require("mongoose");

// Pedido de material gratuito fora do blog (seção 28 do SISTEMA.md). Hoje só o
// "Kit clientes inativos" do catálogo (servicos.marck0101.com.br). Um registro
// por pessoa e material: pedir de novo não duplica, só soma em `requests`.
const KINDS = ["material"];
const LEAD_SOURCES = ["planilha-inativos"];

const LeadSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: KINDS, default: "material" },
    leadSource: { type: String, enum: LEAD_SOURCES, required: true },

    // Só o painel vê o email
    email: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, trim: true, default: "" },

    // Marcou "quero receber a newsletter" em algum pedido (nunca volta a false
    // por um pedido sem a caixa: quem quiser sair usa o link do email)
    newsletter: { type: Boolean, default: false },
    subscriber: { type: mongoose.Schema.Types.ObjectId, ref: "Subscriber", default: null },

    // Origem do primeiro pedido (mesmo formato do Subscriber.source)
    source: {
      path: { type: String, default: "" },
      landingPath: { type: String, default: "" },
      referrer: { type: String, default: "" },
      utmSource: { type: String, default: "" },
      utmMedium: { type: String, default: "" },
      utmCampaign: { type: String, default: "" },
      utmContent: { type: String, default: "" },
      utmTerm: { type: String, default: "" },
    },

    requests: { type: Number, default: 0 },
    lastRequestAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

LeadSchema.index({ leadSource: 1, email: 1 }, { unique: true });
LeadSchema.index({ createdAt: -1 });

module.exports = mongoose.models.Lead || mongoose.model("Lead", LeadSchema);
module.exports.KINDS = KINDS;
module.exports.LEAD_SOURCES = LEAD_SOURCES;
