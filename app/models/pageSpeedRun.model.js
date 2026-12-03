const mongoose = require("mongoose");

// Medição do PageSpeed Insights (celular) de uma URL (PERF-05). Um documento por
// tentativa: `ok: false` guarda o erro e não conta para o limite semanal, mas
// manda a URL para o fim do rodízio (uma URL que sempre falha não trava as outras).
const PageSpeedRunSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    pagePath: { type: String, required: true },
    post: { type: mongoose.Schema.Types.ObjectId, ref: "BlogPost", default: null },
    strategy: { type: String, default: "mobile" },
    measuredAt: { type: Date, required: true },
    day: { type: String, required: true }, // "YYYY-MM-DD" em Brasília (limite de 1 por semana)
    ok: { type: Boolean, required: true },
    error: { type: String, default: null },
    // Laboratório (Lighthouse). INP não existe em laboratório: fica null e o TBT faz as vezes
    nota: { type: Number, default: null }, // 0–100
    lcpMs: { type: Number, default: null },
    cls: { type: Number, default: null },
    tbtMs: { type: Number, default: null },
    fcpMs: { type: Number, default: null },
    inpMs: { type: Number, default: null },
  },
  { versionKey: false }
);

PageSpeedRunSchema.index({ url: 1, measuredAt: -1 });

module.exports = mongoose.models.PageSpeedRun || mongoose.model("PageSpeedRun", PageSpeedRunSchema);
