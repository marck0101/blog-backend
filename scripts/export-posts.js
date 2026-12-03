/**
 * Exporta posts do banco para pastas no formato do content/ (post.json + content.html),
 * para revisar o texto fora do painel. SÓ LÊ o banco: nada muda nos posts.
 *
 * Uso (PowerShell, na pasta do blog-backend):
 *   node scripts/export-posts.js --tag em-revisao --out C:\dev\saidas\seo\dados\rascunhos         # banco DEV
 *   node scripts/export-posts.js --tag em-revisao --out C:\dev\saidas\seo\dados\rascunhos --prod  # PRODUÇÃO (só leitura)
 *   node scripts/export-posts.js <slug> [<slug>...] --out <pasta> [--prod]
 *
 * Regras:
 * - Só lê. Nunca grava no banco.
 * - Exporta só o que o post já tem de público ou editorial: título, slug, resumo, categoria,
 *   tema, tags, resposta direta, FAQ, season, capa e alt, status e plannedAt (para conferir).
 *   Nada de autor, e-mail, estatística nem histórico.
 * - Não sobrescreve uma pasta que já existe, a não ser com --force.
 * - Recusa salvar dentro do repositório fora de content/ (para não misturar com o código).
 */
require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const BlogPost = require("../app/models/blogpost.model");

const REPO = path.resolve(__dirname, "..");
const FIELDS = "title slug excerpt category cluster isPillar tags directAnswer faq season seasonOrder coverImage coverImageAlt status plannedAt content";

function option(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Documento do banco -> { meta, html }, com post.json no formato do import-draft */
function toFiles(post) {
  const meta = {
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt || "",
    category: post.category,
    cluster: post.cluster || null,
    isPillar: Boolean(post.isPillar),
    tags: post.tags || [],
    directAnswer: post.directAnswer || "",
    faq: (post.faq || []).map(({ question, answer }) => ({ question, answer })),
    season: post.season || null,
    seasonOrder: post.seasonOrder ?? null,
    coverImage: post.coverImage || null,
    coverImageAlt: post.coverImageAlt || null,
    // Só para conferência: o import-draft não muda status de post existente
    status: post.status,
    plannedAt: post.plannedAt ? new Date(post.plannedAt).toISOString() : null,
    file: "content.html",
  };
  return { meta, html: post.content || "" };
}

/** Pasta de saída válida: fora do repositório ou dentro de content/ */
function assertOutDir(out) {
  if (!out) throw new Error("Informe --out <pasta>");
  const abs = path.resolve(out);
  const rel = path.relative(REPO, abs);
  const inside = rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  if (inside && !(rel === "content" || rel.startsWith(`content${path.sep}`))) {
    throw new Error("Dentro do repositório, só em content/");
  }
  return abs;
}

/** Grava as pastas; devolve a lista do que fez */
function writeAll(posts, outDir, { force = false } = {}) {
  const done = [];
  for (const post of posts) {
    const { meta, html } = toFiles(post);
    const dir = path.join(outDir, meta.slug);
    if (fs.existsSync(dir) && !force) {
      done.push(`${meta.slug}: pulado (pasta já existe; use --force)`);
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "post.json"), JSON.stringify(meta, null, 2) + "\n");
    fs.writeFileSync(path.join(dir, "content.html"), html.endsWith("\n") ? html : html + "\n");
    done.push(`${meta.slug}: exportado (${meta.status})`);
  }
  return done;
}

function query(args) {
  const tag = option(args, "--tag");
  const slugs = args.filter((a, i) => !a.startsWith("--") && !["--tag", "--out"].includes(args[i - 1]));
  if (!tag && !slugs.length) throw new Error("Informe --tag <tag> ou os slugs");
  const q = { deletedAt: null };
  if (tag) q.tags = tag;
  if (slugs.length) q.slug = { $in: slugs };
  return q;
}

async function main(args = process.argv.slice(2)) {
  const PROD = args.includes("--prod");
  const outDir = assertOutDir(option(args, "--out"));
  const q = query(args);
  const uri = PROD ? process.env.MONGO_URI_PROD : process.env.MONGO_URI_DEV;
  if (!uri) throw new Error(`Defina ${PROD ? "MONGO_URI_PROD" : "MONGO_URI_DEV"} no .env`);
  await mongoose.connect(uri);
  try {
    const posts = await BlogPost.find(q).select(FIELDS).sort({ plannedAt: 1, slug: 1 }).lean();
    console.log(`[${PROD ? "PROD" : "DEV"}] ${posts.length} post(s) em ${outDir}`);
    for (const line of writeAll(posts, outDir, { force: args.includes("--force") })) console.log(`- ${line}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { main, toFiles, writeAll, assertOutDir, query };
