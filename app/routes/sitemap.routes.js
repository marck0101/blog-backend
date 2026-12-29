const express = require("express");
const router = express.Router();
const connectDB = require("../config/db.config");
const BlogPost = require("../models/blogpost.model");
const Season = require("../models/season.model");
const CATEGORIES = require("../config/categories");
const CLUSTERS = require("../config/clusters");
const { contentDate } = require("../utils/contentDate");
const { indexNowKey } = require("../services/indexnow.service");
const { MIN_POSTS_TO_INDEX_SEASON } = require("../config/seasonIndex");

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
// Blog satélite no Blogger (02/12/2026): mesmo autor (@id https://marck0101.com.br/#person)
const SATELLITE_BLOG = [
  "- [Blog no Blogger](https://marck0101.blogspot.com/): blog satélite do mesmo autor, com artigos práticos sobre marketing digital, tráfego pago, growth e tecnologia.",
  "- [Sobre o autor](https://marck0101.blogspot.com/p/sobre-o-autor.html): página do autor no blog satélite: Marcos Henrique Corrêa, gestor de tráfego e desenvolvedor full stack no noroeste do RS.",
  "- [Skills no Claude Code: como criar a sua, passo a passo](https://marck0101.blogspot.com/2026/12/skills-claude-code-como-criar.html): pasta, SKILL.md, frontmatter, argumentos e cuidados, com um exemplo real de relatório semanal.",
];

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
 * mais recente (por data de conteúdo). Cada season só entra com pelo menos
 * MIN_POSTS_TO_INDEX_SEASON posts publicados: página rasa fica fora (e leva
 * noindex,follow no prerender do front).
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
  const seasonCount = new Map();
  for (const p of posts) if (p.season) seasonCount.set(p.season, (seasonCount.get(p.season) || 0) + 1);
  const seasons = await Season.find({ slug: { $in: [...seasonLastmod.keys()] } }, { slug: 1 }).lean();
  const indexableSeasons = seasons.filter((x) => seasonCount.get(x.slug) >= MIN_POSTS_TO_INDEX_SEASON);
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
          ...indexableSeasons.map((x) => ({ loc: `${SITE_URL}/seasons/${x.slug}`, lastmod: seasonLastmod.get(x.slug) })),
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
 * Montagem e regras em app/services/llms.service.js (OPS-02 mede o tamanho).
 */
const {
  PUBLISHED, LLMS_TITLE, LLMS_SUMMARY, oneLine, linkText, dateBR, categoryLabel, postLink, publicSeasons,
  buildLlmsFull, llmsFullSize, formatMB,
} = require("../services/llms.service");

const LLMS_RECENT = 10;
// Cache curto na CDN: post novo aparece em até 5 min
const LLMS_CACHE = "public, max-age=0, s-maxage=300, stale-while-revalidate=86400";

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

## Blog satélite (Blogger)

${SATELLITE_BLOG.join("\n")}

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


router.get("/llms-full.txt", async (req, res) => {
  try {
    await connectDB();
    const { txt, posts } = await buildLlmsFull();
    // OPS-02: tamanho visível com `curl -I` e aviso no log ao passar de 2 MB
    // (o email diário de pendências também avisa, em alerts.service)
    const size = llmsFullSize(txt, posts);
    res.setHeader("X-Llms-Full-Bytes", String(size.bytes));
    if (size.warn) {
      console.warn(`[LLMS-FULL] ${formatMB(size.bytes)} com ${posts} posts: perto do limite de 4,5 MB da Vercel (OPS-02)`);
    }
    sendText(res, txt);
  } catch (err) {
    console.error("[LLMS-FULL]", err);
    res.status(500).send("Erro ao gerar llms-full.txt");
  }
});

module.exports = router;
