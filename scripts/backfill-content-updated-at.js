/**
 * Preenche contentUpdatedAt (data da última mudança no que o leitor lê) dos
 * posts publicados que ainda não têm. É a data usada no lastmod do sitemap.
 *
 * Para cada post publicado sem contentUpdatedAt:
 *   1. usa a data da última revisão em que mudou o título, o texto, o resumo,
 *      a resposta direta ou o FAQ em relação à revisão anterior;
 *   2. sem histórico que mostre mudança, usa publishedAt.
 * Nunca fica antes de publishedAt.
 *
 * Mudança de texto é comparada SEM as tags HTML: edição técnica em lote
 * (links, UTM) só mexe em atributos e não conta como mudança de conteúdo.
 * Em compensação, trocar só uma imagem também não conta. O dry run mostra a
 * versão escolhida de cada post para conferir antes de gravar.
 *
 *   node scripts/backfill-content-updated-at.js            → mostra o que gravaria (dry run)
 *   node scripts/backfill-content-updated-at.js --apply    → grava
 *
 * Usa MONGO_URI_PROD com NODE_ENV=production, senão MONGO_URI_DEV.
 * Só grava onde contentUpdatedAt está vazio: pode rodar de novo sem efeito.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const BlogPost = require("../app/models/blogpost.model");
const PostRevision = require("../app/models/postRevision.model");

const text = (v) => (v == null ? "" : String(v));
const plain = (html) => text(html).replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** Só o que o leitor lê, comparável entre duas versões (links e tags de fora) */
function readable(snapshot = {}) {
  return JSON.stringify([
    text(snapshot.title).trim(),
    plain(snapshot.content),
    text(snapshot.excerpt).trim(),
    text(snapshot.directAnswer).trim(),
    (snapshot.faq || []).map((f) => [text(f?.question).trim(), text(f?.answer).trim()]),
  ]);
}

/**
 * Data de conteúdo a partir das revisões (ordem crescente de versão) e do post.
 * Devolve { date, version }: version é a revisão escolhida ou null (publishedAt).
 */
function contentDateFromRevisions(post, revisions) {
  let chosen = null;
  for (let i = 1; i < revisions.length; i++) {
    if (readable(revisions[i].snapshot) !== readable(revisions[i - 1].snapshot)) chosen = revisions[i];
  }
  const published = new Date(post.publishedAt);
  if (!chosen) return { date: published, version: null };
  const date = new Date(chosen.createdAt);
  return date > published ? { date, version: chosen.version } : { date: published, version: null };
}

async function main(args = process.argv.slice(2)) {
  const apply = args.includes("--apply");
  const MONGO_URI = process.env.NODE_ENV === "production" ? process.env.MONGO_URI_PROD : process.env.MONGO_URI_DEV;
  if (!MONGO_URI) throw new Error("Defina MONGO_URI_PROD (NODE_ENV=production) ou MONGO_URI_DEV no .env");

  await mongoose.connect(MONGO_URI);
  console.log(`Banco: ${process.env.NODE_ENV === "production" ? "PRODUÇÃO" : "local"} | ${apply ? "GRAVANDO" : "dry run"}`);

  try {
    const posts = await BlogPost.find(
      { published: true, deletedAt: null, publishedAt: { $ne: null }, contentUpdatedAt: null },
      "slug publishedAt"
    ).lean();

    const writes = [];
    for (const post of posts) {
      const revisions = await PostRevision.find({ post: post._id }).sort({ version: 1 }).select("version snapshot createdAt").lean();
      const { date, version } = contentDateFromRevisions(post, revisions);
      console.log(`${post.slug}: ${date.toISOString()} (${version ? `revisão v${version}` : "publishedAt"})`);
      writes.push({ updateOne: { filter: { _id: post._id, contentUpdatedAt: null }, update: { $set: { contentUpdatedAt: date } } } });
    }

    if (apply && writes.length) {
      // timestamps: false: não mexe no updatedAt
      const result = await BlogPost.bulkWrite(writes, { timestamps: false });
      console.log(`Atualizados: ${result.modifiedCount}`);
    } else {
      console.log(`${writes.length} post(s) publicado(s) sem contentUpdatedAt seriam preenchidos`);
    }
    return { total: writes.length };
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { readable, contentDateFromRevisions, main };
