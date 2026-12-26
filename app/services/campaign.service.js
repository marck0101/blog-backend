const transporter = require("../config/mailer");
const Subscriber = require("../models/subscriber.model");
const BlogPost = require("../models/blogpost.model");
const { slugFromTitle } = require("../utils/slug");
const Campaign = require("../models/campaign.model");
const campaignEmail = require("../templates/campaign.email");
const escapeHtml = require("../utils/escapeHtml");
const { SITE_URL, unsubscribeUrl } = require("../config/urls");
const tracking = require("./tracking.service");
const { dayKey } = require("../utils/dates");
const { readNewsletterSettings } = require("../models/newsletterSettings.model");

// Envios automáticos: no máximo 1 por dia por assinante (envio manual não conta)
const AUTO_KINDS = ["post-notification", "digest"];
const DAILY_LIMIT_ERROR = "Já recebeu um e-mail automático hoje (limite de 1 por dia)";

/**
 * Trava de 1 e-mail automático por dia: troca lastAutoEmailDay para hoje só se
 * ainda não for hoje. updateOne num documento é atômico no Mongo, então dois
 * envios ao mesmo tempo nunca pegam a mesma vaga. true = pode enviar.
 */
async function claimDailySlot(subscriberId, day) {
  const res = await Subscriber.updateOne({ _id: subscriberId, lastAutoEmailDay: { $ne: day } }, { $set: { lastAutoEmailDay: day } });
  return res.modifiedCount === 1;
}

// Falhou o envio: devolve a vaga do dia (outro envio automático ainda pode sair)
function releaseDailySlot(subscriberId, day) {
  return Subscriber.updateOne({ _id: subscriberId, lastAutoEmailDay: day }, { $set: { lastAutoEmailDay: null } });
}

// Orçamento de tempo por chamada de /send. A Vercel encerra a função
// (10s no plano hobby), então paramos antes e o painel chama de novo.
const TIME_BUDGET_MS = 7000;
const CONCURRENCY = 5;

function audienceFilter(audience = {}) {
  const filter = { status: "active" };

  switch (audience.type) {
    case "members":
      filter.tier = "member";
      break;
    case "categories":
      filter.categories = { $in: audience.categories || [] };
      break;
    case "selected":
      filter._id = { $in: audience.subscribers || [] };
      break;
    case "lists":
      filter.lists = { $in: audience.lists || [] };
      break;
    case "all":
    default:
      break;
  }

  if (audience.excludeMembers && ["all", "categories", "lists"].includes(audience.type)) {
    filter.tier = { $ne: "member" };
  }

  return filter;
}

function isMailerConfigured() {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

function countAudience(audience) {
  return Subscriber.countDocuments(audienceFilter(audience));
}

// Contagem + amostra de quem vai receber (para conferir antes de enviar)
async function previewAudience(audience, limit = 8) {
  const filter = audienceFilter(audience);
  const [count, sample] = await Promise.all([
    Subscriber.countDocuments(filter),
    Subscriber.find(filter, "name email tier").sort({ tier: -1, name: 1 }).limit(limit),
  ]);
  return { count, sample };
}

// Público configurado no post → público do envio ("post-category" segue a categoria atual)
function postAudience(post) {
  const a = post.emailAudience || {};
  if (!a.type || a.type === "post-category") {
    return { type: "categories", categories: [post.category], excludeMembers: Boolean(a.excludeMembers) };
  }
  return {
    type: a.type,
    categories: a.categories || [],
    subscribers: a.subscribers || [],
    lists: a.lists || [],
    excludeMembers: Boolean(a.excludeMembers),
  };
}

const defaultPostSubject = (post) => `Novo artigo: ${post.title} | marck0101`;

// Monta o envio (sem salvar) a partir do post e do que foi preparado nele
function campaignFromPost(post) {
  return new Campaign({
    kind: "post-notification",
    post: post._id,
    subject: (post.emailSubject || "").trim() || defaultPostSubject(post),
    preheader: (post.emailPreheader || "").trim() || post.excerpt || "",
    content: postTeaserHtml(post),
    audience: postAudience(post),
  });
}

// Link do post só se ele estiver publicado (rascunho não tem página pública)
async function resolvePostUrl(campaign) {
  if (!campaign.post) return null;
  const post = await BlogPost.findOne(
    { _id: campaign.post, published: true, deletedAt: null },
    "slug"
  );
  return post ? `${SITE_URL}/blog/${post.slug}` : null;
}

// UTMs nos links para o blog: sem eles, quem chega pelo email aparece como
// tráfego "direto" no GA4. Links para outros sites ficam como estão.
// Padrão de UTM 1.2 (newsletter): campaign `aviso-post-<slug do post>`, até 100
// caracteres. Sem post (envio avulso) ou sem o link do post, fica a regra antiga:
// `aviso-post-` ou `envio-` + slug do assunto.
const UTM_CAMPAIGN_MAX = 100;
const UTM_CONTENT_BOTAO = "botao-rodape"; // o único botão do e-mail fica depois do texto
const UTM_CONTENT_LINK = "link-texto";

// Slug do post a partir do link dele (`<SITE_URL>/blog/<slug>`)
function postSlugFromUrl(postUrl) {
  if (!postUrl || !postUrl.startsWith(`${SITE_URL}/blog/`)) return "";
  try {
    const parts = new URL(postUrl).pathname.split("/").filter(Boolean);
    return parts[0] === "blog" && parts.length === 2 ? decodeURIComponent(parts[1]) : "";
  } catch {
    return "";
  }
}

function utmCampaignName(campaign, postUrl) {
  const isPost = campaign.kind === "post-notification";
  const prefix = isPost ? "aviso-post" : "envio";
  const postSlug = isPost ? postSlugFromUrl(postUrl) : "";
  const slug = postSlug || slugFromTitle(campaign.subject);
  return `${prefix}-${slug}`.slice(0, UTM_CAMPAIGN_MAX).replace(/-+$/, "");
}

function withUtm(url, campaignName, content) {
  if (!url || !url.startsWith(SITE_URL)) return url;
  try {
    const u = new URL(url);
    if (u.searchParams.has("utm_source")) return url;
    u.searchParams.set("utm_source", "newsletter");
    u.searchParams.set("utm_medium", "email");
    u.searchParams.set("utm_campaign", campaignName);
    u.searchParams.set("utm_content", content);
    return u.toString();
  } catch {
    return url;
  }
}

function contentWithUtm(html, campaignName) {
  return (html || "").replace(/href="([^"]+)"/g, (match, href) => {
    const decoded = href.replace(/&amp;/g, "&");
    const tagged = withUtm(decoded, campaignName, UTM_CONTENT_LINK);
    return tagged === decoded ? match : `href="${tagged.replace(/&/g, "&amp;")}"`;
  });
}

function buildMail(campaign, subscriber, postUrl) {
  // Teste (sem _id de assinante) não rastreia: não suja as métricas
  const tracked = campaign.tracking && campaign._id && subscriber._id;
  const unsub = unsubscribeUrl(subscriber.token, tracked ? campaign._id : null);
  const utmName = utmCampaignName(campaign, postUrl);

  let content = contentWithUtm(campaign.content, utmName);
  let buttonUrl = withUtm(postUrl, utmName, UTM_CONTENT_BOTAO);
  if (tracked) {
    content = tracking.trackLinks(content, campaign._id, subscriber._id);
    if (buttonUrl) buttonUrl = tracking.clickUrl(campaign._id, subscriber._id, buttonUrl);
  }

  return {
    from: `"marck0101" <${process.env.GMAIL_USER}>`,
    to: subscriber.email,
    subject: campaign.subject,
    // Botão "cancelar inscrição" do Gmail/Yahoo: POST direto na API (RFC 8058)
    headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    html: campaignEmail({
      subscriberName: subscriber.name,
      subject: campaign.subject,
      preheader: campaign.preheader,
      content,
      isMemberContent: campaign.audience?.type === "members",
      postUrl: buttonUrl,
      unsubscribeUrl: unsub,
      openPixelUrl: tracked ? tracking.openPixelUrl(campaign._id, subscriber._id) : null,
    }),
  };
}

// postUrl permite testar o botão de um post que ainda não foi publicado
async function sendTest(campaign, email, postUrlOverride) {
  const postUrl = postUrlOverride || (await resolvePostUrl(campaign));
  const mail = buildMail(campaign, { email, name: "teste", token: "teste" }, postUrl);
  return transporter.sendMail({ ...mail, subject: `[TESTE] ${mail.subject}` });
}

/**
 * Fixa a lista de destinatários na primeira chamada e envia os pendentes
 * até estourar o orçamento de tempo. Pode ser chamada várias vezes.
 */
async function processCampaign(campaign) {
  if (campaign.status === "draft") {
    const subscribers = await Subscriber.find(audienceFilter(campaign.audience), "_id email");
    campaign.recipients = subscribers.map((s) => ({ subscriber: s._id, email: s.email }));
    campaign.status = "sending";
    campaign.startedAt = new Date();
    campaign.tracking = true;
    await campaign.save();
  }

  const started = Date.now();
  const postUrl = await resolvePostUrl(campaign);
  const auto = AUTO_KINDS.includes(campaign.kind);
  const today = dayKey();
  const pending = campaign.recipients.filter((r) => r.status === "pending");

  // Carrega nome/token atualizados (e descarta quem cancelou nesse meio tempo)
  const subs = await Subscriber.find({
    _id: { $in: pending.map((r) => r.subscriber) },
  });
  const byId = new Map(subs.map((s) => [String(s._id), s]));

  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    if (Date.now() - started > TIME_BUDGET_MS) break;

    const batch = pending.slice(i, i + CONCURRENCY);

    await Promise.all(
      batch.map(async (recipient) => {
        const subscriber = byId.get(String(recipient.subscriber));

        if (!subscriber || subscriber.status !== "active") {
          recipient.status = "failed";
          recipient.error = "Assinante removido ou inscrição cancelada";
          return;
        }

        if (auto && !(await claimDailySlot(subscriber._id, today))) {
          recipient.status = "skipped";
          recipient.error = DAILY_LIMIT_ERROR;
          return;
        }

        try {
          await transporter.sendMail(buildMail(campaign, subscriber, postUrl));
          recipient.status = "sent";
          recipient.sentAt = new Date();
        } catch (err) {
          if (auto) await releaseDailySlot(subscriber._id, today);
          recipient.status = "failed";
          recipient.error = err.message;
        }
      })
    );

    campaign.markModified("recipients");
    await campaign.save();
  }

  if (!campaign.recipients.some((r) => r.status === "pending")) {
    campaign.status = "sent";
    campaign.sentAt = new Date();
    await campaign.save();
    console.log(`[CAMPAIGN] "${campaign.subject}" concluído`, campaign.stats());
  }

  return campaign;
}

// Chamada do post para email: desperta interesse e leva ao blog (botão
// "Continuar lendo" vem do template), em vez de copiar o artigo inteiro.
function postTeaserHtml(post) {
  const teaser = (post.emailTeaser || "").trim() || post.excerpt || "";
  const paragraphs = teaser
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

  return [
    post.coverImage
      ? `<p><img src="${escapeHtml(post.coverImage)}" alt="" style="width: 100%; height: auto; display: block;"></p>`
      : "",
    `<h2>${escapeHtml(post.title)}</h2>`,
    paragraphs,
  ].join("");
}

/**
 * Aviso de post novo: vira um envio registrado (aparece em Envios, com
 * destinatários e "tentar de novo"). Um aviso por post, mesmo que ele seja
 * despublicado e publicado de novo.
 */
async function notifyNewPost(post) {
  if (post.emailNotify === false) return null;

  // Modo semanal: o post entra no próximo resumo (digest.service), sem aviso próprio
  const { mode } = await readNewsletterSettings();
  if (mode === "semanal") {
    console.log(`[EMAIL] Modo semanal: "${post.title}" vai no próximo resumo`);
    return null;
  }

  const existing = await Campaign.findOne({ kind: "post-notification", post: post._id });
  if (existing) return existing;

  const campaign = await campaignFromPost(post).save();

  const count = await countAudience(campaign.audience);
  if (count === 0) {
    console.log(`[EMAIL] Nenhum destinatário para o aviso de "${post.title}"; fica como rascunho`);
    return campaign;
  }

  // Sem credenciais fica como rascunho, para enviar depois pelo painel
  if (!isMailerConfigured()) {
    console.error("[EMAIL] GMAIL_USER/GMAIL_APP_PASSWORD ausentes; aviso fica como rascunho");
    return campaign;
  }

  // Envia dentro da própria requisição (serverless não roda em background).
  // Se sobrar alguém, o envio fica "enviando" e dá para continuar em Envios.
  return processCampaign(campaign);
}

/**
 * Avisos de post publicado que ficaram em rascunho (R-EMAIL-03: não saem
 * sozinhos — público vazio ou email sem configuração na hora da publicação).
 * Usado pelo alerta diário e pelo Dashboard. [{ _id, subject, post: { _id, title } }]
 */
async function unsentPostNotices() {
  const drafts = await Campaign.find({ kind: "post-notification", status: "draft" }).select("_id subject post").lean();
  if (!drafts.length) return [];
  const posts = await BlogPost.find({ _id: { $in: drafts.map((c) => c.post).filter(Boolean) }, published: true, deletedAt: null })
    .select("_id title")
    .lean();
  const byId = new Map(posts.map((p) => [String(p._id), p]));
  return drafts.filter((c) => byId.has(String(c.post))).map((c) => ({ ...c, post: byId.get(String(c.post)) }));
}

module.exports = {
  DAILY_LIMIT_ERROR,
  claimDailySlot,
  postTeaserHtml,
  unsentPostNotices,
  audienceFilter,
  countAudience,
  previewAudience,
  campaignFromPost,
  isMailerConfigured,
  sendTest,
  processCampaign,
  notifyNewPost,
  utmCampaignName,
  postSlugFromUrl,
};
