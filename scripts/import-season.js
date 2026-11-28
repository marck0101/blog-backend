/**
 * Importa os posts de uma season (content/<season>/season.json + HTMLs) como RASCUNHO.
 *
 * Uso:
 *   node scripts/import-season.js content/midia-paga-na-pratica            # simulação no banco DEV
 *   node scripts/import-season.js content/midia-paga-na-pratica --apply    # grava no banco DEV
 *   node scripts/import-season.js content/midia-paga-na-pratica --apply --prod
 *   ... --update   atualiza rascunhos que já existem com o mesmo slug
 *                  (a data do calendário, plannedAt, nunca muda no --update: é gerida no painel)
 *
 * Regras de segurança:
 * - Sempre grava status "draft" (published false, sem plannedAt) — nunca publica nem dispara e-mail.
 * - Post existente que não é rascunho (publicado/planejado) nunca é alterado.
 * - Sem --apply, só mostra o que faria.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const BlogPost = require("../app/models/blogpost.model");
const Season = require("../app/models/season.model");
const { ensureDefaultSeasons } = require("../app/services/season.service");
const { seoFields } = require("./post-meta");
const { sanitizeHtml } = require("../app/utils/sanitizeHtml");

// Trechos que não podem aparecer no conteúdo público (prefixo interno de nomenclatura etc.)
const FORBIDDEN = [/\bGH_/];

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const APPLY = args.includes("--apply");
const PROD = args.includes("--prod");
const UPDATE = args.includes("--update");


const MONGO_URI = PROD ? process.env.MONGO_URI_PROD : process.env.MONGO_URI_DEV;

function loadSeason(seasonDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(seasonDir, "season.json"), "utf8"));
  return manifest.posts.map((p) => {
    const content = fs.readFileSync(path.join(seasonDir, p.file), "utf8");
    for (const re of FORBIDDEN) {
      if (re.test(content) || re.test(p.title)) {
        throw new Error(`${p.file}: contém trecho proibido (${re})`);
      }
    }
    if ((p.excerpt || "").length > 160) throw new Error(`${p.file}: excerpt com mais de 160 caracteres`);
    return {
      title: p.title,
      slug: p.slug,
      excerpt: p.excerpt,
      category: p.category,
      // Mesma limpeza do painel (SEC-01)
      content: sanitizeHtml(content),
      season: manifest.season,
      seasonOrder: p.seasonOrder,
      ...seoFields(p, p.file),
    };
  });
}

// Campos gravados no banco. Rascunho novo entra sem data; no --update a data que o
// Cowork ou o Marcos já deram no painel fica como está (P-20261128-15).
function draftFields(data, existing) {
  const draft = { ...data, status: "draft", published: false };
  if (!existing) draft.plannedAt = null;
  return draft;
}

async function main() {
  if (!dir) {
    console.error("Informe a pasta da season. Ex.: node scripts/import-season.js content/midia-paga-na-pratica");
    process.exit(1);
  }
  const posts = loadSeason(path.resolve(dir));
  console.log(`[season] ${posts.length} posts · banco ${PROD ? "PROD" : "DEV"} · ${APPLY ? "GRAVANDO" : "simulação"}${UPDATE ? " · --update" : ""}`);

  await mongoose.connect(MONGO_URI);

  // A season precisa existir no banco (as iniciais são cadastradas sozinhas)
  if (APPLY) await ensureDefaultSeasons();
  const seasonSlug = posts[0]?.season;
  if (APPLY && seasonSlug && !(await Season.exists({ slug: seasonSlug }))) {
    throw new Error(`Season "${seasonSlug}" não existe. Crie em /admin/seasons antes de importar.`);
  }

  for (const data of posts) {
    const existing = await BlogPost.findOne({ slug: data.slug }).select("_id status deletedAt");

    if (existing && existing.status !== "draft") {
      console.log(`  pular   ${data.slug} (existe com status ${existing.status})`);
      continue;
    }
    if (existing && !UPDATE) {
      console.log(`  pular   ${data.slug} (rascunho já existe; use --update)`);
      continue;
    }

    const draft = draftFields(data, existing);

    if (!APPLY) {
      console.log(`  ${existing ? "atualiz." : "criar  "} ${data.slug}`);
      continue;
    }

    if (existing) {
      await BlogPost.updateOne({ _id: existing._id }, { $set: draft }, { runValidators: true });
      console.log(`  atualizado ${data.slug}`);
    } else {
      await BlogPost.create(draft);
      console.log(`  criado     ${data.slug}`);
    }
  }

  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error("[season] erro:", err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = { loadSeason, draftFields };
