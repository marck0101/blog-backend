// Lógica pura do relatório de links internos pendentes (sem rede, banco nem arquivo).
// O script scripts/links-pendentes.mjs só busca os dados e grava o Markdown.
//
// Post = { title, slug, previousSlugs?, content, status, deletedAt?, cluster?, isPillar? }
//   status "published" = no ar | "planned" = agendado | outros (draft) não entram.

export const SITE_URL = "https://blog.marck0101.com.br";
// Título curto demais ("Ads", "SEO") casaria em qualquer texto: só confere a partir daqui
export const MIN_TITLE_LENGTH = 8;

export const isPublished = (p) => p?.status === "published" && !p.deletedAt;
export const isScheduled = (p) => p?.status === "planned" && !p.deletedAt;

/** Minúsculas, sem acento, espaços colapsados */
export function norm(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const ENTITIES = { "&amp;": "&", "&nbsp;": " ", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">" };

/** HTML (ou Markdown) -> texto corrido, sem tags */
export function stripHtml(html) {
  return String(html ?? "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|nbsp|quot|lt|gt|apos|#39);/g, (m) => ENTITIES[m])
    .replace(/\s+/g, " ")
    .trim();
}

/** Todo destino de link do conteúdo: href="..." (HTML) e ](...) (Markdown) */
export function extractHrefs(content) {
  const text = String(content ?? "");
  const out = [];
  for (const m of text.matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) out.push(m[1] ?? m[2] ?? m[3]);
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)/g)) out.push(m[1]);
  return out.map((h) => h.replace(/&amp;/g, "&").trim()).filter(Boolean);
}

/**
 * Caminho interno de um destino de link: "/blog/<slug>" -> "/blog/<slug>".
 * URL completa só vale se for do site; relativo ("/blog/x", "blog/x") vale sempre.
 * Ignora query, âncora e barra final. Devolve null para link externo.
 */
export function internalPath(href, siteUrl = SITE_URL) {
  let h = String(href ?? "").trim();
  if (!h || /^(mailto|tel|javascript):/i.test(h)) return null;
  if (/^(https?:)?\/\//i.test(h)) {
    let url;
    try {
      url = new URL(h.startsWith("//") ? `https:${h}` : h);
    } catch {
      return null;
    }
    const site = new URL(siteUrl);
    if (url.hostname.replace(/^www\./, "") !== site.hostname.replace(/^www\./, "")) return null;
    h = url.pathname;
  }
  h = h.split("#")[0].split("?")[0];
  if (!h.startsWith("/")) h = `/${h}`;
  h = h.replace(/\/+$/, "") || "/";
  return decodeURI(h).toLowerCase();
}

/** Caminhos que contam como link para o post (slug atual e endereços antigos) */
export function postPaths(post) {
  return [post.slug, ...(post.previousSlugs || [])].filter(Boolean).map((s) => `/blog/${s}`.toLowerCase());
}

/** O conteúdo tem link (href HTML, Markdown ou URL escrita por extenso) para o post? */
export function linksTo(content, target, siteUrl = SITE_URL) {
  const paths = new Set(postPaths(target));
  if (extractHrefs(content).some((h) => paths.has(internalPath(h, siteUrl)))) return true;
  // URL por extenso no texto (ex.: "veja https://site/blog/slug") também leva o leitor ao post
  const host = new URL(siteUrl).hostname.replace(/^www\./, "").replace(/\./g, "\\.");
  const bare = new RegExp(`(?:https?://)?(?:www\\.)?${host}(/[^\\s"'<>)]*)`, "gi");
  for (const m of String(content ?? "").matchAll(bare)) {
    if (paths.has(internalPath(m[1], siteUrl))) return true;
  }
  return false;
}

/** O texto (sem tags) cita o título do post como expressão inteira? */
export function mentionsTitle(content, target) {
  const title = norm(target.title);
  if (title.length < MIN_TITLE_LENGTH) return false;
  const text = norm(stripHtml(content));
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(text);
}

/**
 * (a) Para cada post PUBLICADO, os agendados que o citam (título) sem linkar.
 * Retorna [{ target, sources: [post agendado] }], só alvos com pendência.
 */
export function findScheduledMentions(posts, siteUrl = SITE_URL) {
  const scheduled = posts.filter(isScheduled);
  const out = [];
  for (const target of posts.filter(isPublished)) {
    const sources = scheduled.filter(
      (s) => mentionsTitle(s.content, target) && !linksTo(s.content, target, siteUrl)
    );
    if (sources.length) out.push({ target, sources });
  }
  return out;
}

/**
 * (b) Posts publicados de um tema que não linkam o pilar publicado do tema.
 * clusters = lista de app/config/clusters.js.
 * Retorna { missing: [{ cluster, pillar, posts }], noPillar: [cluster slugs sem pilar publicado] }.
 */
export function findMissingPillarLinks(posts, clusters, siteUrl = SITE_URL) {
  const published = posts.filter(isPublished);
  const missing = [];
  const noPillar = [];
  for (const c of clusters) {
    const pillar = published.find((p) => p.cluster === c.slug && p.isPillar);
    if (!pillar) {
      noPillar.push(c.slug);
      continue;
    }
    const lacking = published.filter(
      (p) => p.cluster === c.slug && p !== pillar && !p.isPillar && !linksTo(p.content, pillar, siteUrl)
    );
    if (lacking.length) missing.push({ cluster: c, pillar, posts: lacking });
  }
  return { missing, noPillar };
}

const postLine = (p, siteUrl) => `[${p.title}](${siteUrl}/blog/${p.slug})`;

/** Markdown do relatório */
export function buildReport({ posts, clusters, date, siteUrl = SITE_URL, source = "api" }) {
  const mentions = findScheduledMentions(posts, siteUrl);
  const { missing, noPillar } = findMissingPillarLinks(posts, clusters, siteUrl);
  const nScheduled = posts.filter(isScheduled).length;
  const L = [];
  L.push(`# Links internos pendentes (${date})`, "");
  L.push(
    `Fonte: ${source}. Publicados: ${posts.filter(isPublished).length}. Agendados lidos: ${nScheduled}. Só leitura: nada foi alterado.`,
    ""
  );

  L.push("## 1. Agendados que citam um post publicado sem linkar", "");
  if (source === "api") {
    L.push("_Modo API não enxerga agendados (só a API do painel ou o banco). Rode com `--db` para esta seção._", "");
  } else if (!mentions.length) L.push("Nenhuma pendência.", "");
  for (const { target, sources } of mentions) {
    L.push(`- **${postLine(target, siteUrl)}** é citado em:`);
    for (const s of sources) L.push(`  - agendado: ${s.title} (\`${s.slug}\`)`);
  }
  if (mentions.length) L.push("");

  L.push("## 2. Posts de um tema que não linkam o pilar", "");
  if (!missing.length) L.push("Nenhuma pendência.", "");
  for (const { cluster, pillar, posts: lacking } of missing) {
    L.push(`### ${cluster.title} (\`${cluster.slug}\`)`, "", `Pilar: ${postLine(pillar, siteUrl)}`, "");
    for (const p of lacking) L.push(`- ${postLine(p, siteUrl)}`);
    L.push("");
  }
  if (noPillar.length) {
    L.push(`_Temas sem pilar publicado (não conferidos): ${noPillar.map((s) => `\`${s}\``).join(", ")}._`, "");
  }
  return L.join("\n");
}
