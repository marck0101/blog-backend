const mongoose = require("mongoose");

// Clique num link do redirecionador do prospect0101 (/r/<token>). Sem IP e sem user agent completo
// (LGPD): só a família do navegador e o tipo de aparelho. empresaId/cardId são ids opacos do
// prospect0101. Ele puxa por GET /api/r/clicks; aqui o clique fica 400 dias e some sozinho.
const LinkClickSchema = new mongoose.Schema(
  {
    tokenId: { type: String, required: true },
    empresaId: { type: String, default: "" },
    cardId: { type: String, default: "" },
    canal: { type: String, default: "" },
    campanha: { type: String, default: "" },
    destino: { type: String, required: true },
    browser: { type: String, default: "" },
    device: { type: String, default: "" },
    // Robô ou pré-visualização de link: registrado, mas o prospect0101 não põe no card
    automated: { type: Boolean, default: false },
    at: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

LinkClickSchema.index({ tokenId: 1, at: -1 });
LinkClickSchema.index({ at: 1 }, { expireAfterSeconds: 400 * 24 * 60 * 60 });

module.exports = mongoose.models.LinkClick || mongoose.model("LinkClick", LinkClickSchema);
