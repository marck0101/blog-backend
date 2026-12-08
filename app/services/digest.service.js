const BlogPost = require("../models/blogpost.model");
const Campaign = require("../models/campaign.model");
const escapeHtml = require("../utils/escapeHtml");
const { SITE_URL } = require("../config/urls");
const { dayKey, addDays, startOfDay } = require("../utils/dates");
const { readNewsletterSettings } = require("../models/newsletterSettings.model");
const { processCampaign, isMailerConfigured, countAudience } = require("./campaign.service");

/**
 * Resumo semanal da newsletter (modo "semanal" em NewsletterSettings).
 * Roda dentro da rotina diária; só faz algo no dia da semana escolhido.
 * - Um resumo por dia de envio: digestKey único no banco (cron repetido não duplica).
 * - Posts publicados desde o último resumo (ou nos últimos 7 dias), até 2 ou 3.
 *   Se só saiu 1, completa com o post anterior mais recente para fechar 2 links.
 * - Links com UTM do Padrão de UTM: newsletter / email / newsletter-semana-AAAA-MM-DD / link-N.
 * - O limite de 1 e-mail automático por dia vale aqui também (campaign.service).
 */

const MIN_LINKS = 2;

// Dia da semana (0 = domingo) do dia AAAA-MM-DD, sem depender do fuso da máquina
const weekdayOf = (key) => new Date(`${key}T12:00:00Z`).getUTCDay();

function digestUtmUrl(slug, day, position) {
  const u = new URL(`${SITE_URL}/blog/${slug}`);
  u.searchParams.set("utm_source", "newsletter");
  u.searchParams.set("utm_medium", "email");
  u.searchParams.set("utm_campaign", `newsletter-semana-${day}`);
  u.searchParams.set("utm_content", `link-${position}`);
  return u.toString();
}

function digestHtml(posts, day) {
  return posts
    .map((post, i) => {
      const url = escapeHtml(digestUtmUrl(post.slug, day, i + 1));
      const teaser = (post.emailTeaser || "").trim() || post.excerpt || "";
      return [
        `<h2><a href="${url}">${escapeHtml(post.title)}</a></h2>`,
        teaser ? `<p>${escapeHtml(teaser).replace(/\n/g, "<br>")}</p>` : "",
        `<p><a href="${url}">Ler no blog →</a></p>`,
      ].join("");
    })
    .join("<hr>");
}

const subjectFor = (template, posts) => template.replace(/\{titulo\}/g, posts[0]?.title || "").trim();

const publishedFilter = { published: true, deletedAt: null, emailNotify: { $ne: false } };
const POST_FIELDS = "_id slug title excerpt emailTeaser category publishedAt";

/** Posts do resumo: novos desde `since` (mais recentes primeiro), completando até 2 com anteriores */
async function pickPosts(since, now, max) {
  const fresh = await BlogPost.find({ ...publishedFilter, publishedAt: { $gt: since, $lte: now } })
    .sort({ publishedAt: -1 })
    .limit(max)
    .select(POST_FIELDS)
    .lean();
  if (fresh.length === 0 || fresh.length >= MIN_LINKS) return fresh;
  const older = await BlogPost.find({ ...publishedFilter, publishedAt: { $lte: since }, _id: { $nin: fresh.map((p) => p._id) } })
    .sort({ publishedAt: -1 })
    .limit(MIN_LINKS - fresh.length)
    .select(POST_FIELDS)
    .lean();
  return [...fresh, ...older];
}

/**
 * Monta e envia o resumo de hoje, se for o dia. Devolve o que aconteceu
 * (vai para o resumo da rotina): { status, campaignId?, posts? }.
 */
async function runWeeklyDigest(now = new Date()) {
  const settings = await readNewsletterSettings();
  if (settings.mode !== "semanal") return { status: "modo-post" };

  const day = dayKey(now);
  if (weekdayOf(day) !== settings.digestWeekday) return { status: "fora-do-dia" };

  const digestKey = `resumo-${day}`;
  const existing = await Campaign.findOne({ digestKey }).select("_id status").lean();
  if (existing) return { status: "ja-criado", campaignId: existing._id };

  const last = await Campaign.findOne({ kind: "digest" }).sort({ createdAt: -1 }).select("createdAt").lean();
  const since = last?.createdAt || startOfDay(addDays(day, -7));
  const posts = await pickPosts(since, now, settings.digestLinks);
  if (!posts.some((p) => p.publishedAt > since)) return { status: "sem-posts-novos" };

  const categories = [...new Set(posts.map((p) => p.category).filter(Boolean))];
  let campaign;
  try {
    campaign = await Campaign.create({
      kind: "digest",
      digestKey,
      subject: subjectFor(settings.digestSubject, posts),
      preheader: posts.map((p) => p.title).join(" · ").slice(0, 150),
      content: digestHtml(posts, day),
      audience: { type: "categories", categories },
    });
  } catch (err) {
    // Outra execução criou no mesmo instante: o índice único segurou
    if (err?.code === 11000) return { status: "ja-criado" };
    throw err;
  }

  const result = { status: "rascunho", campaignId: campaign._id, posts: posts.map((p) => p.slug) };
  if ((await countAudience(campaign.audience)) === 0) return result;
  if (!isMailerConfigured()) return result;

  const sent = await processCampaign(campaign);
  return { ...result, status: sent.status === "sent" ? "enviado" : "enviando" };
}

module.exports = { runWeeklyDigest, digestUtmUrl, weekdayOf, subjectFor };
