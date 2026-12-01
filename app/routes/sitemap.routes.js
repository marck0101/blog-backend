const express = require("express");
const router = express.Router();
const connectDB = require("../config/db.config");
const BlogPost = require("../models/blogpost.model");
const Season = require("../models/season.model");
const CATEGORIES = require("../config/categories");
const CLUSTERS = require("../config/clusters");
const { indexNowKey } = require("../services/indexnow.service");

const SITE_URL = "https://blog.marck0101.com.br";

// "/" redireciona para "/blog" — só URLs canônicas entram no sitemap.
// changefreq/priority são ignorados pelo Google; lastmod é o que importa.
const STATIC_PAGES = [{ loc: `${SITE_URL}/blog` }, { loc: `${SITE_URL}/pre-diagnostico` }];
// Sobre o autor: página fixa (muda só com deploy do front), sem lastmod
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

router.get("/sitemap.xml", async (req, res) => {
  try {
    await connectDB();

    const posts = await BlogPost.find(
      { published: true, deletedAt: null },
      { slug: 1, updatedAt: 1, publishedAt: 1, season: 1, cluster: 1 }
    ).sort({ publishedAt: -1 });

    // Seasons entram só se têm episódio publicado; lastmod = episódio mais recente
    const seasonLastmod = new Map();
    for (const p of posts) {
      if (p.season && !seasonLastmod.has(p.season)) seasonLastmod.set(p.season, p.updatedAt || p.publishedAt);
    }
    const seasons = await Season.find({ slug: { $in: [...seasonLastmod.keys()] } }, { slug: 1 }).lean();
    const seasonEntries = seasons.length
      ? urlEntry(`${SITE_URL}/seasons`, toW3CDate(Math.max(...seasons.map((x) => new Date(seasonLastmod.get(x.slug))))) ) +
        seasons.map((x) => urlEntry(`${SITE_URL}/seasons/${x.slug}`, toW3CDate(seasonLastmod.get(x.slug)))).join("")
      : "";

    // Temas (R-CLU-03): só os que têm post publicado; lastmod = post mais recente do tema
    const clusterLastmod = new Map();
    for (const p of posts) {
      if (p.cluster && !clusterLastmod.has(p.cluster)) clusterLastmod.set(p.cluster, p.updatedAt || p.publishedAt);
    }
    const clusterEntries = CLUSTERS.filter((c) => clusterLastmod.has(c.slug))
      .map((c) => urlEntry(`${SITE_URL}/temas/${c.slug}`, toW3CDate(clusterLastmod.get(c.slug))))
      .join("");

    const latest = posts[0]
      ? toW3CDate(posts[0].updatedAt || posts[0].publishedAt)
      : null;

    const staticEntries = STATIC_PAGES.map(({ loc }) => urlEntry(loc, latest)).join("");

    const postEntries = posts
      .map((post) =>
        urlEntry(
          `${SITE_URL}/blog/${post.slug}`,
          toW3CDate(post.updatedAt || post.publishedAt)
        )
      )
      .join("");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${staticEntries}${urlEntry(ABOUT_URL)}${clusterEntries}${seasonEntries}${postEntries}
</urlset>`;

    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
    res.send(xml);
  } catch (err) {
    console.error("[SITEMAP]", err);
    res.status(500).send("Erro ao gerar sitemap");
  }
});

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
