/* ================= ARQUIVOS PARA IA (llmstxt.org) =================
 * Gerados do banco a cada acesso: publicar um post (no painel ou pelo cron)
 * já atualiza os dois, sem passo manual. Só entra o que é público:
 * post publicado e fora da lixeira, season com episódio publicado.
 *   /llms.txt       mapa curto: os 10 posts mais recentes, seasons e categorias
 *   /llms-full.txt  conteúdo completo de todos os posts publicados, em Markdown
 * As rotas ficam em app/routes/sitemap.routes.js; a montagem do texto fica
 * aqui para a rotina diária medir o tamanho do /llms-full.txt (OPS-02).
 */
const TurndownService = require("turndown");
const BlogPost = require("../models/blogpost.model");
const Season = require("../models/season.model");
const CATEGORIES = require("../config/categories");
const CLUSTERS = require("../config/clusters");
const { BLOG_FAQ, SEASONS_FAQ } = require("../config/siteFaq");
const { contentDate } = require("../utils/contentDate");

const SITE_URL = "https://blog.marck0101.com.br";
// Sobre o autor: página fixa (muda só com deploy do front), sem lastmod
const ABOUT_URL = `${SITE_URL}/sobre`;

const PUBLISHED = { published: true, deletedAt: null };

/* OPS-02: a Vercel corta a resposta de uma função em 4,5 MB. O /llms-full.txt
 * cresce ~10 KB por post; passando de 2 MB entra no email de pendências e é
 * hora de dividir por ano (/llms-full-2026.txt) ou gerar estático. */
const LLMS_FULL_WARN_BYTES = 2 * 1024 * 1024;
const VERCEL_RESPONSE_LIMIT_BYTES = 4.5 * 1024 * 1024;

const LLMS_TITLE = "# Blog do Marcos Henrique Corrêa";
const LLMS_SUMMARY =
  "> Artigos práticos em português sobre marketing digital, tráfego pago, growth e tecnologia, escritos por Marcos Henrique Corrêa, desenvolvedor full stack e gestor de tráfego.";

// Markdown de uma linha: sem quebras que quebrariam a lista
const oneLine = (str = "") => String(str).replace(/\s+/g, " ").trim();
// Texto de link Markdown: colchetes do título ("[TESTE] ...") quebrariam o link
const linkText = (str = "") => oneLine(str).replace(/([[\]])/g, "\\$1");
const dateBR = (d) => (d ? new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "");
const categoryLabel = (slug) => CATEGORIES.find((c) => c.slug === slug)?.label || slug;
const postLink = (p) => `${SITE_URL}/blog/${p.slug}`;

// Seasons públicas (com pelo menos um episódio publicado), na ordem do painel
async function publicSeasons() {
  const [seasons, counts] = await Promise.all([
    Season.find({}, { slug: 1, title: 1, description: 1, faq: 1, order: 1 }).sort({ order: 1, createdAt: 1 }).lean(),
    BlogPost.aggregate([{ $match: { ...PUBLISHED, season: { $ne: null } } }, { $group: { _id: "$season", n: { $sum: 1 } } }]),
  ]);
  const episodes = new Map(counts.map((c) => [c._id, c.n]));
  return seasons.filter((s) => episodes.has(s.slug)).map((s) => ({ ...s, episodes: episodes.get(s.slug) }));
}

// HTML do editor (TipTap) → Markdown. Links do próprio blog viram absolutos;
// embeds e scripts saem (não são texto).
function markdownConverter() {
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
  });
  td.remove(["script", "style", "iframe", "noscript", "button", "form"]);
  const absolute = (url = "") => (url.startsWith("/") ? `${SITE_URL}${url}` : url);
  td.addRule("absoluteLinks", {
    filter: (node) => node.nodeName === "A" && node.getAttribute("href"),
    replacement: (content, node) => (content.trim() ? `[${content}](${absolute(node.getAttribute("href"))})` : ""),
  });
  td.addRule("absoluteImages", {
    filter: "img",
    replacement: (content, node) => {
      const src = node.getAttribute("src");
      return src ? `![${oneLine(node.getAttribute("alt") || "")}](${absolute(src)})` : "";
    },
  });
  // Títulos do post ficam abaixo do título do artigo ("##"): h2 → ###, h3 → ####
  td.addRule("nestedHeadings", {
    filter: ["h1", "h2", "h3", "h4", "h5", "h6"],
    replacement: (content, node) => {
      const level = Math.min(6, Math.max(3, Number(node.nodeName[1]) + 1));
      return `\n\n${"#".repeat(level)} ${oneLine(content)}\n\n`;
    },
  });
  // O editor põe <p> dentro de cada <li>: item com um parágrafo só vira lista
  // compacta (sem linha em branco entre os itens)
  td.addRule("tightListParagraph", {
    filter: (node) =>
      node.nodeName === "P" && node.parentNode?.nodeName === "LI" && node.parentNode.children.length === 1,
    replacement: (content) => content,
  });
  return td;
}

const faqMarkdown = (faq, heading) => {
  const pairs = (faq || []).filter((f) => f?.question?.trim() && f?.answer?.trim());
  if (!pairs.length) return "";
  return `\n\n${heading} Perguntas frequentes\n\n${pairs.map((f) => `**${oneLine(f.question)}**\n\n${f.answer.trim()}`).join("\n\n")}`;
};

/** Texto do /llms-full.txt e quantos posts entraram. */
async function buildLlmsFull() {
  const [posts, seasons] = await Promise.all([
    BlogPost.find(PUBLISHED, {
      slug: 1, title: 1, excerpt: 1, directAnswer: 1, content: 1, category: 1, tags: 1,
      season: 1, seasonOrder: 1, cluster: 1, isPillar: 1, faq: 1, readingMinutes: 1, publishedAt: 1, contentUpdatedAt: 1, seo: 1,
    })
      .sort({ publishedAt: -1, _id: -1 })
      .lean(),
    publicSeasons(),
  ]);
  const seasonTitle = new Map(seasons.map((s) => [s.slug, s.title]));
  const td = markdownConverter();

  const articles = posts.map((p) => {
    const meta = [
      `- URL: ${postLink(p)}`,
      `- Publicado em: ${dateBR(p.publishedAt)}`,
      contentDate(p) && dateBR(contentDate(p)) !== dateBR(p.publishedAt) ? `- Atualizado em: ${dateBR(contentDate(p))}` : "",
      `- Categoria: ${categoryLabel(p.category)}`,
      p.season && seasonTitle.has(p.season)
        ? `- Season: ${seasonTitle.get(p.season)}${p.seasonOrder ? ` (episódio ${p.seasonOrder})` : ""}`
        : "",
      p.cluster && CLUSTERS.some((c) => c.slug === p.cluster)
        ? `- Tema: ${CLUSTERS.find((c) => c.slug === p.cluster).title}${p.isPillar ? " (artigo principal do tema)" : ""}`
        : "",
      p.tags?.length ? `- Tags: ${p.tags.map((t) => t.replace(/-/g, " ")).join(", ")}` : "",
      p.readingMinutes ? `- Leitura: ${p.readingMinutes} min` : "",
      "- Autor: Marcos Henrique Corrêa",
    ].filter(Boolean);
    const summary = oneLine(p.seo?.description || p.excerpt);
    const answer = p.directAnswer?.trim() ? `\n\n**Resposta direta:** ${oneLine(p.directAnswer)}` : "";
    const body = td.turndown(p.content || "").trim();
    return `## ${oneLine(p.title)}\n\n${meta.join("\n")}${summary ? `\n\n> ${summary}` : ""}${answer}\n\n${body}${faqMarkdown(p.faq, "###")}`;
  });

  const seasonBlocks = seasons.map(
    (s) =>
      `## Season: ${oneLine(s.title)}\n\n- URL: ${SITE_URL}/seasons/${s.slug}\n- Episódios publicados: ${s.episodes}${
        s.description ? `\n\n${s.description.trim()}` : ""
      }${faqMarkdown(s.faq, "###")}`
  );

  // Mesmo FAQ visível na home e em /seasons
  const qa = (items) => items.map((f) => `**${oneLine(f.question)}**\n\n${f.answer.trim()}`).join("\n\n");
  const about = `## Sobre o blog\n\n- Autor: Marcos Henrique Corrêa (https://marck0101.com.br/), gestor de tráfego e desenvolvedor no noroeste do RS. Página do autor: ${ABOUT_URL}\n- Site: ${SITE_URL}/blog\n\n${qa(BLOG_FAQ)}\n\n### Sobre as seasons\n\n${qa(SEASONS_FAQ)}`;

  const txt = `${LLMS_TITLE} — conteúdo completo

${LLMS_SUMMARY}

Todos os ${posts.length} artigos publicados, do mais recente ao mais antigo, com o texto integral em Markdown. Gerado automaticamente a cada publicação. Versão resumida: ${SITE_URL}/llms.txt

${[about, ...articles, ...seasonBlocks].join("\n\n---\n\n")}
`;
  return { txt, posts: posts.length };
}

/** Tamanho em bytes (UTF-8): é o que conta para o limite da Vercel, não o número de caracteres. */
const byteSize = (txt) => Buffer.byteLength(txt, "utf8");

/** Tamanho do texto e se passou do limite de aviso (OPS-02). */
function llmsFullSize(txt, posts, warnBytes = LLMS_FULL_WARN_BYTES) {
  const bytes = byteSize(txt);
  return {
    bytes,
    posts,
    bytesPerPost: posts ? Math.round(bytes / posts) : 0,
    warnBytes,
    limitBytes: VERCEL_RESPONSE_LIMIT_BYTES,
    warn: bytes >= warnBytes,
  };
}

const formatMB = (bytes) => `${(bytes / 1024 / 1024).toFixed(2).replace(".", ",")} MB`;

module.exports = {
  SITE_URL,
  ABOUT_URL,
  PUBLISHED,
  LLMS_TITLE,
  LLMS_SUMMARY,
  LLMS_FULL_WARN_BYTES,
  VERCEL_RESPONSE_LIMIT_BYTES,
  oneLine,
  linkText,
  dateBR,
  categoryLabel,
  postLink,
  publicSeasons,
  buildLlmsFull,
  byteSize,
  llmsFullSize,
  formatMB,
};
