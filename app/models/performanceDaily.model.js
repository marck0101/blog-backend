const mongoose = require("mongoose");

// Desempenho de uma página em um dia, por fonte (GA4 ou Search Console).
// Um documento por dia × fonte × pagePath; a coleta diária regrava (upsert)
// porque as duas fontes revisam números recentes. O painel só lê daqui.
const PerformanceDailySchema = new mongoose.Schema(
  {
    day: { type: String, required: true }, // "YYYY-MM-DD"
    source: { type: String, enum: ["ga4", "gsc"], required: true },
    pagePath: { type: String, required: true },
    // Preenchido quando o caminho é /blog/<slug> (slug atual ou antigo)
    post: { type: mongoose.Schema.Types.ObjectId, ref: "BlogPost", default: null },
    // GA4
    views: { type: Number, default: 0 },
    sessions: { type: Number, default: 0 },
    users: { type: Number, default: 0 },
    engagementSeconds: { type: Number, default: 0 },
    keyEvents: { type: Number, default: 0 },
    // Funil da newsletter (PERF-04): newsletter_cta_click → newsletter_form_start → generate_lead
    ctaClicks: { type: Number, default: 0 },
    formStarts: { type: Number, default: 0 },
    leads: { type: Number, default: 0 },
    // Search Console
    clicks: { type: Number, default: 0 },
    impressions: { type: Number, default: 0 },
    ctr: { type: Number, default: 0 },
    position: { type: Number, default: 0 },
    collectedAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

PerformanceDailySchema.index({ day: 1, source: 1, pagePath: 1 }, { unique: true });
PerformanceDailySchema.index({ post: 1, day: 1 });

module.exports =
  mongoose.models.PerformanceDaily || mongoose.model("PerformanceDaily", PerformanceDailySchema);
