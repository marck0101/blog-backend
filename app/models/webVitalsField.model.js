const mongoose = require("mongoose");

// Core Web Vitals de campo por página, dos eventos do web-vitals no GA4 (PERF-05).
// MÉDIA dos visitantes nos últimos 28 dias, não o p75 do Google (a Data API não dá
// percentil). Retrato: cada coleta regrava a janela e apaga o que não voltou.
const stat = new mongoose.Schema({ media: Number, amostras: Number }, { _id: false });

const WebVitalsFieldSchema = new mongoose.Schema(
  {
    pagePath: { type: String, required: true, unique: true },
    lcp: { type: stat, default: null }, // ms
    inp: { type: stat, default: null }, // ms
    cls: { type: stat, default: null }, // sem unidade
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    collectedAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

module.exports = mongoose.models.WebVitalsField || mongoose.model("WebVitalsField", WebVitalsFieldSchema);
