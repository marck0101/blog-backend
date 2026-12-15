const mongoose = require("mongoose");
const { FEATURES } = require("../config/features");

// Configuração do site num documento só (key "site"). Hoje: os recursos do
// blog ligados/desligados pelo painel.
const featureFields = Object.fromEntries(
  Object.entries(FEATURES).map(([name, on]) => [name, { type: Boolean, default: on }])
);

const SiteSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "site" },
    features: { type: new mongoose.Schema(featureFields, { _id: false }), default: () => ({}) },
    // Meta de receita mensal do Cockpit (R$). Sem valor: COCKPIT_META_MENSAL ou o padrão.
    cockpitMetaMensal: { type: Number, min: 0, max: 100000000 },
    // Metas semanais do placar (chave do número -> meta). Sem valor: sem meta.
    cockpitPlacarMetas: { type: Map, of: Number, default: undefined },
    // Caixa de inscrição no meio do post (recurso newsletterMidPost). Texto editável em Recursos.
    newsletterBox: {
      type: new mongoose.Schema(
        {
          promessa: { type: String, trim: true, maxlength: 160 },
          isca: { type: String, trim: true, maxlength: 120 },
          iscaUrl: { type: String, trim: true, maxlength: 500 },
        },
        { _id: false }
      ),
      default: undefined,
    },
    // Cursor da inspeção de URL do Search Console (rodada atual, última execução, cota)
    searchConsoleCursor: { type: mongoose.Schema.Types.Mixed, default: undefined },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

module.exports = mongoose.models.SiteSettings || mongoose.model("SiteSettings", SiteSettingsSchema);
