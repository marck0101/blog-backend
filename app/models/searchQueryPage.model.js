const mongoose = require("mongoose");

// Busca × página do Search Console nos últimos 28 dias (PERF-04, "Quase lá no Google").
// É um retrato: cada coleta regrava a janela inteira e apaga o que não voltou.
// Não confundir com SearchQuery (buscas feitas dentro do blog).
const SearchQueryPageSchema = new mongoose.Schema(
  {
    query: { type: String, required: true },
    pagePath: { type: String, required: true },
    // Preenchido quando o caminho é /blog/<slug> (slug atual ou antigo)
    post: { type: mongoose.Schema.Types.ObjectId, ref: "BlogPost", default: null },
    clicks: { type: Number, default: 0 },
    impressions: { type: Number, default: 0 },
    ctr: { type: Number, default: 0 },
    position: { type: Number, default: 0 },
    // Janela coletada ("YYYY-MM-DD")
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    collectedAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

SearchQueryPageSchema.index({ query: 1, pagePath: 1 }, { unique: true });
SearchQueryPageSchema.index({ post: 1, impressions: -1 });

module.exports =
  mongoose.models.SearchQueryPage || mongoose.model("SearchQueryPage", SearchQueryPageSchema);
