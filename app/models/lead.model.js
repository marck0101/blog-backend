const mongoose = require("mongoose");

// Pedidos que chegam por formulário público (seção 28 do SISTEMA.md):
// - kind "material": material gratuito. Hoje o "Kit clientes inativos" do catálogo
//   (servicos.marck0101.com.br). Um registro por pessoa e material: pedir de novo
//   não duplica, só soma em `requests`.
// - kind "pedido": pedido de trabalho. Hoje o pré-diagnóstico do blog
//   (/pre-diagnostico). O mesmo contato em até 24 h atualiza o registro e soma em
//   `requests`; depois disso é um pedido novo (R-LEAD-09).
const KINDS = ["material", "pedido"];
const LEAD_SOURCES = ["planilha-inativos", "pre-diagnostico"];

// Índice único do material (R-LEAD-02). Parcial: o pedido de trabalho pode não ter
// e-mail (contato por WhatsApp) e pode se repetir. Nome fixo para o
// scripts/migrate-lead-index.js achar o índice antigo (leadSource_1_email_1).
const MATERIAL_INDEX = "lead_material_email_unico";

const LeadSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: KINDS, default: "material" },
    leadSource: { type: String, enum: LEAD_SOURCES, required: true },

    // Só o painel vê o contato. Material: email obrigatório. Pedido: email OU
    // telefone (só dígitos, com 55 na frente), conforme o que a pessoa escreveu.
    email: {
      type: String,
      trim: true,
      lowercase: true,
      required: [
        function () {
          return this.kind !== "pedido";
        },
        "Informe o email",
      ],
    },
    phone: { type: String, trim: true },
    name: { type: String, trim: true, default: "" },

    // Pedido de trabalho (pré-diagnóstico): o que a pessoa escreveu no formulário
    business: { type: String, trim: true, default: "" },
    city: { type: String, trim: true, default: "" },
    message: { type: String, trim: true, default: "" },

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
      // ?ref= do link (a LP manda ref=lp) e ?de= (post do blog de onde a pessoa veio)
      ref: { type: String, default: "" },
      from: { type: String, default: "" },
    },

    requests: { type: Number, default: 0 },
    lastRequestAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

LeadSchema.index(
  { leadSource: 1, email: 1 },
  { unique: true, name: MATERIAL_INDEX, partialFilterExpression: { kind: "material" } }
);
// Pedido repetido (R-LEAD-09): procura o mesmo contato nas últimas 24 h
LeadSchema.index({ leadSource: 1, email: 1, lastRequestAt: -1 }, { name: "lead_pedido_email" });
LeadSchema.index({ leadSource: 1, phone: 1, lastRequestAt: -1 }, { name: "lead_pedido_telefone" });
LeadSchema.index({ createdAt: -1 });

module.exports = mongoose.models.Lead || mongoose.model("Lead", LeadSchema);
module.exports.KINDS = KINDS;
module.exports.LEAD_SOURCES = LEAD_SOURCES;
module.exports.MATERIAL_INDEX = MATERIAL_INDEX;
