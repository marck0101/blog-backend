const express = require("express");
const router = express.Router();
const connectDB = require("../config/db.config");
const BlogPost = require("../models/blogpost.model");
const Season = require("../models/season.model");
const CATEGORIES = require("../config/categories");
const CLUSTERS = require("../config/clusters");
const { contentDate } = require("../utils/contentDate");
const { indexNowKey } = require("../services/indexnow.service");

const SITE_URL = "https://blog.marck0101.com.br";

// "/" redireciona para "/blog" — só URLs canônicas entram no sitemap.
// Sem changefreq/priority (o Google ignora); lastmod só quando há data real.
// /sitemap.xml é um índice por tipo: /sitemap-posts.xml, /sitemap-temas.xml e
// /sitemap-paginas.xml. O lastmod de um post é a data de conteúdo
// (contentUpdatedAt, senão publishedAt), nunca o updatedAt do Mongo nem a data
// do build: gravação técnica (links, UTM) não pode dizer "mudou".
const PRE_DIAGNOSTICO_URL = `${SITE_URL}/pre-diagnostico`;
// Páginas fixas (mudam só com deploy do front): sem data real, sem lastmod
const ABOUT_URL = `${SITE_URL}/sobre`;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toW3CDate(date) {
  return new Date(date).toISOString().split("T")[0];
}

function urlEntry(loc, lastmod) {
  return `
  <url>
    <loc>${escapeXml(loc)}</loc>${lastmod ? `
    <lastmod>${lastmod}</lastmod>` : ""}
  </url>`;
}

const maxDate = (dates) => {
  const valid = dates.filter(Boolean).map((d) => new Date(d).getTime());
  return valid.length ? new Date(Math.max(...valid)) : null;
};

function sitemapEntry(loc, lastmod) {
  return `
  <sitemap>
    <loc>${escapeXml(loc)}</loc>${lastmod ? `
    <lastmod>${toW3CDate(lastmod)}</lastmod>` : ""}
  </sitemap>`;
}

const urlsetXml = (entries) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map((e) => urlEntry(e.loc, e.lastmod ? toW3CDate(e.lastmod) : null)).join("")}
</urlset>`;

/**
 * Entradas de cada sitemap filho, já com o lastmod real (Date ou null).
 * Temas e seasons só entram se têm post publicado; a data deles é a do post
 * mais recente (por data de conteúdo).
 */
async function sitemapSections() {
  await connectDB();
  const rows = await BlogPost.find(
    { published: true, deletedAt: null },
    { slug: 1, contentUpdatedAt: 1, publishedAt: 1, season: 1, cluster: 1 }
  )
    .sort({ publishedAt: -1 })
    .lean();
  const posts = rows.map((p) => ({ ...p, lastmod: contentDate(p) }));

  const latestBy = (key) => {
    const map = new Map();
    for (const p of posts) {
      if (!p[key]) continue;
      map.set(p[key], maxDate([map.get(p[key]), p.lastmod]));
    }
    return map;
  };

  const seasonLastmod = latestBy("season");
  const seasons = await Season.find({ slug: { $in: [...seasonLastmod.keys()] } }, { slug: 1 }).lean();
  const clusterLastmod = latestBy("cluster");

  const paginas = [
    { loc: `${SITE_URL}/blog`, lastmod: maxDate(posts.map((p) => p.lastmod)) },
    { loc: PRE_DIAGNOSTICO_URL },
    { loc: ABOUT_URL },
  ];
  const temas = [
    ...CLUSTERS.filter((c) => clusterLastmod.has(c.slug)).map((c) => ({
      loc: `${SITE_URL}/temas/${c.slug}`,
      lastmod: clusterLastmod.get(c.slug),
    })),
    ...(seasons.length
      ? [
          { loc: `${SITE_URL}/seasons`, lastmod: maxDate(seasons.map((x) => seasonLastmod.get(x.slug))) },
          ...seasons.map((x) => ({ loc: `${SITE_URL}/seasons/${x.slug}`, lastmod: seasonLastmod.get(x.slug) })),
        ]
      : []),
  ];
  const postEntries = posts.map((p) => ({ loc: `${SITE_URL}/blog/${p.slug}`, lastmod: p.lastmod }));

  return { posts: postEntries, temas, paginas };
}

function sendXml(res, xml) {
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
  res.send(xml);
}

// Índice: um filho por tipo; o lastmod do filho é o maior lastmod dentro dele
router.get("/sitemap.xml", async (req, res) => {
  try {
    const sections = await sitemapSections();
    const children = [
      ["sitemap-posts.xml", sections.posts],
      ["sitemap-temas.xml", sections.temas],
      ["sitemap-paginas.xml", sections.paginas],
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${children
      .map(([file, entries]) => sitemapEntry(`${SITE_URL}/${file}`, maxDate(entries.map((e) => e.lastmod))))
      .join("")}
</sitemapindex>`;
    sendXml(res, xml);
  } catch (err) {
    console.error("[SITEMAP]", err);
    res.status(500).send("Erro ao gerar sitemap");
  }
});

for (const [file, section] of [
  ["/sitemap-posts.xml", "posts"],
  ["/sitemap-temas.xml", "temas"],
  ["/sitemap-paginas.xml", "paginas"],
]) {
  router.get(file, async (req, res) => {
    try {
      sendXml(res, urlsetXml((await sitemapSections())[section]));
    } catch (err) {
      console.error("[SITEMAP]", err);
      res.status(500).send("Erro ao gerar sitemap");
    }
  });
}

router.get("/rss.xml", async (req, res) => {
  try {
    await connectDB();

    const posts = await BlogPost.find(
      { published: true, deletedAt: null },
      { slug: 1, title: 1, excerpt: 1, seo: 1, category: 1, publishedAt: 1, updatedAt: 1 }
    )
      .sort({ publishedAt: -1 })
      .limit(50);

    const items = posts
      .map((post) => {
        const link = `${SITE_URL}/blog/${post.slug}`;
        const description = post.seo?.description || post.excerpt || "";
        return `
    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <description>${escapeXml(description)}</description>
      <category>${escapeXml(post.category)}</category>
      <dc:creator>Marcos Henrique Corrêa</dc:creator>
      <pubDate>${new Date(post.publishedAt || post.updatedAt).toUTCString()}</pubDate>
    </item>`;
      })
      .join("");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Blog do Marcos Henrique Corrêa</title>
    <link>${SITE_URL}/blog</link>
    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml" />
    <description>Artigos sobre marketing digital, tráfego pago, growth e tecnologia.</description>
    <language>pt-BR</language>${items}
  </channel>
</rss>`;

    res.setHeader("Content-Type", "application/rss+xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
    res.send(xml);
  } catch (err) {
    console.error("[RSS]", err);
    res.status(500).send("Erro ao gerar RSS");
  }
});

// Chave do IndexNow: os buscadores conferem que o aviso veio do dono do domínio
// (blog.marck0101.com.br/indexnow-key.txt é reescrito para cá pelo front)
router.get("/indexnow-key.txt", (req, res) => {
  const key = indexNowKey();
  if (!key) return res.status(404).type("text/plain").send("Not found");
  res.set("Cache-Control", "public, max-age=86400");
  res.type("text/plain").send(key);
});

/* ================= ARQUIVOS PARA IA (llmstxt.org) =================
 * Gerados do banco a cada acesso: publicar um post (no painel ou pelo cron)
 * já atualiza os dois, sem passo manual. Só entra o que é público:
 * post publicado e fora da lixeira, season com episódio publicado.
 *   /llms.txt       mapa curto: os 10 posts mais recentes, seasons e categorias
 *   /llms-full.txt  conteúdo completo de todos os posts publicados, em Markdown
 */
const TurndownService = require("turndown");
const { BLOG_FAQ, SEASONS_FAQ } = require("../config/siteFaq");

const LLMS_RECENT = 10;
const PUBLISHED = { published: true, deletedAt: null };
// Cache curto na CDN: post novo aparece em até 5 min
const LLMS_CACHE = "public, max-age=0, s-maxage=300, stale-while-revalidate=86400";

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

function sendText(res, txt) {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", LLMS_CACHE);
  res.send(txt);
}

router.get("/llms.txt", async (req, res) => {
  try {
    await connectDB();
    const { publishedCounts } = require("../controllers/cluster.controller");
    const [posts, total, seasons, clusterCounts] = await Promise.all([
      BlogPost.find(PUBLISHED, { slug: 1, title: 1, excerpt: 1, seo: 1, category: 1, publishedAt: 1 })
        .sort({ publishedAt: -1, _id: -1 })
        .limit(LLMS_RECENT)
        .lean(),
      BlogPost.countDocuments(PUBLISHED),
      publicSeasons(),
      publishedCounts(),
    ]);

    // Temas primeiro: é o mapa do que o blog cobre em profundidade (R-CLU-03)
    const clusterItems = CLUSTERS.filter((c) => clusterCounts.has(c.slug)).map(
      (c) => `- [${linkText(c.title)}](${SITE_URL}/temas/${c.slug}): ${clusterCounts.get(c.slug)} artigo(s). ${oneLine(c.description)}`
    );

    const recent = posts.map((p) => {
      const summary = oneLine(p.seo?.description || p.excerpt);
      return `- [${linkText(p.title)}](${postLink(p)}): ${dateBR(p.publishedAt)} · ${categoryLabel(p.category)}${summary ? `. ${summary}` : ""}`;
    });
    const seasonItems = seasons.map(
      (s) => `- [${linkText(s.title)}](${SITE_URL}/seasons/${s.slug}): ${s.episodes} episódio(s)${s.description ? `. ${oneLine(s.description)}` : ""}`
    );
    const categoryItems = CATEGORIES.map(({ slug, label }) => `- [${label}](${SITE_URL}/blog?categoria=${slug})`);

    const txt = `${LLMS_TITLE}

${LLMS_SUMMARY}

- Conteúdo completo de todos os ${total} artigos, em Markdown: ${SITE_URL}/llms-full.txt
- Lista completa e datas: ${SITE_URL}/sitemap.xml
- Últimos artigos (RSS): ${SITE_URL}/rss.xml
- Quem escreve e onde atua: ${ABOUT_URL}
${clusterItems.length ? `\n## Temas (cada um com um artigo principal e os relacionados)\n\n${clusterItems.join("\n")}\n` : ""}
## Artigos mais recentes

${recent.join("\n")}
${seasonItems.length ? `\n## Seasons (séries para ler em sequência)\n\n${seasonItems.join("\n")}\n` : ""}
## Categorias

${categoryItems.join("\n")}

## Optional

- [Todas as seasons](${SITE_URL}/seasons)
- [Política de Privacidade](${SITE_URL}/privacidade)
`;
    sendText(res, txt);
  } catch (err) {
    console.error("[LLMS]", err);
    res.status(500).send("Erro ao gerar llms.txt");
  }
});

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

router.get("/llms-full.txt", async (req, res) => {
  try {
    await connectDB();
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
    sendText(res, txt);
  } catch (err) {
    console.error("[LLMS-FULL]", err);
    res.status(500).send("Erro ao gerar llms-full.txt");
  }
});

module.exports = router;
