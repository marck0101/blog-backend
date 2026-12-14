const mongoose = require("mongoose");

// Como a newsletter sai (documento único, key "newsletter").
// mode "post": um aviso por post publicado (comportamento de sempre).
// mode "semanal": nenhum aviso por post; um resumo por semana, no dia escolhido.
const NEWSLETTER_DEFAULTS = Object.freeze({
  mode: "post",
  digestSubject: "O que saiu no blog esta semana | marck0101",
  digestWeekday: 5, // 0 = domingo ... 5 = sexta (Brasília)
  digestLinks: 3, // 2 ou 3 posts no resumo
});

const NewsletterSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "newsletter" },
    mode: { type: String, enum: ["post", "semanal"], default: NEWSLETTER_DEFAULTS.mode },
    digestSubject: { type: String, trim: true, maxlength: 150, default: NEWSLETTER_DEFAULTS.digestSubject },
    digestWeekday: { type: Number, min: 0, max: 6, default: NEWSLETTER_DEFAULTS.digestWeekday },
    digestLinks: { type: Number, min: 2, max: 3, default: NEWSLETTER_DEFAULTS.digestLinks },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

const NewsletterSettings =
  mongoose.models.NewsletterSettings || mongoose.model("NewsletterSettings", NewsletterSettingsSchema);

/** Configuração atual, com o padrão no que faltar (sem documento = padrão) */
async function readNewsletterSettings() {
  const doc = await NewsletterSettings.findOne({ key: "newsletter" }).lean();
  return {
    mode: doc?.mode || NEWSLETTER_DEFAULTS.mode,
    digestSubject: doc?.digestSubject || NEWSLETTER_DEFAULTS.digestSubject,
    digestWeekday: Number.isInteger(doc?.digestWeekday) ? doc.digestWeekday : NEWSLETTER_DEFAULTS.digestWeekday,
    digestLinks: Number.isInteger(doc?.digestLinks) ? doc.digestLinks : NEWSLETTER_DEFAULTS.digestLinks,
    updatedAt: doc?.updatedAt || null,
  };
}

module.exports = NewsletterSettings;
module.exports.NEWSLETTER_DEFAULTS = NEWSLETTER_DEFAULTS;
module.exports.readNewsletterSettings = readNewsletterSettings;
