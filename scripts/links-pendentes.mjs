/**
 * Relatório SÓ DE LEITURA dos links internos pendentes do blog:
 *  (a) posts agendados que já citam um post publicado (pelo título) sem linkar;
 *  (b) posts de um tema que não linkam o pilar do tema.
 * A lógica está em scripts/lib/linksPendentes.mjs; aqui só entra e sai de dados.
 *
 * Uso (PowerShell, na pasta do blog-backend):
 *   node scripts/links-pendentes.mjs                    # API pública: só publicados (seção b)
 *   node scripts/links-pendentes.mjs --db               # banco DEV: publicados + agendados (a e b)
 *   node scripts/links-pendentes.mjs --db --prod        # banco de PRODUÇÃO (só find, nada é gravado)
 *   opções: --api <url da API>  --out <arquivo.md>  --site <url do site>
 *
 * Os agendados não saem em nenhuma rota pública, por isso o --db.
 * Saída padrão: C:\dev\saidas\blog\links-pendentes-AAAA-MM-DD.md
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_URL, buildReport } from "./lib/linksPendentes.mjs";

/** API pública de produção (docs/OPERACAO.md); o site do blog não serve /api. */
export const API_URL = "https://api.blog.marck0101.com.br/api";

const require = createRequire(import.meta.url);
const CLUSTERS = require("../app/config/clusters");

const FIELDS = "title slug previousSlugs content status plannedAt deletedAt cluster isPillar";

const option = (args, name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

export function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Todos os publicados pela API pública, página a página */
async function fromApi(apiBase) {
  const posts = [];
  for (let page = 1, totalPages = 1; page <= totalPages; page++) {
    const res = await fetch(`${apiBase}/posts/published?limit=100&page=${page}`);
    if (!res.ok) throw new Error(`API respondeu ${res.status} em ${apiBase}/posts/published`);
    const body = await res.json();
    totalPages = body.totalPages || 1;
    for (const p of body.posts) posts.push({ ...p, status: "published" });
  }
  return posts;
}

/** Banco: só find() com select/lean. Nenhuma escrita. */
async function fromDb(prod) {
  require("dotenv").config({ quiet: true });
  const uri = prod ? process.env.MONGO_URI_PROD : process.env.MONGO_URI_DEV;
  if (!uri) throw new Error(`Defina ${prod ? "MONGO_URI_PROD" : "MONGO_URI_DEV"} no .env`);
  const mongoose = require("mongoose");
  const BlogPost = require("../app/models/blogpost.model");
  await mongoose.connect(uri);
  try {
    return await BlogPost.find({ deletedAt: null, status: { $in: ["published", "planned"] } }).select(FIELDS).lean();
  } finally {
    await mongoose.disconnect();
  }
}

export async function main(args = process.argv.slice(2)) {
  const useDb = args.includes("--db");
  const site = option(args, "--site") || SITE_URL;
  const date = today();
  const out = path.resolve(option(args, "--out") || path.join("C:\\dev\\saidas\\blog", `links-pendentes-${date}.md`));

  const posts = useDb ? await fromDb(args.includes("--prod")) : await fromApi(option(args, "--api") || API_URL);
  const md = buildReport({ posts, clusters: CLUSTERS, date, siteUrl: site, source: useDb ? "banco" : "api" });

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, md + "\n");
  console.log(`${posts.length} post(s) lidos. Relatório: ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
