const BlogPost = require("../models/blogpost.model");
const Campaign = require("../models/campaign.model");
const { notifyNewPost, processCampaign, isMailerConfigured } = require("./campaign.service");
const { shareArticle, retryFailedComments } = require("./linkedin.service");
const { runWeeklyDigest } = require("./digest.service");
const { collectAlerts, sendAlerts } = require("./alerts.service");
const { pingPost } = require("./indexnow.service");
const { collectPerformance } = require("./google/collect");
const { runPageSpeed, BUDGET_MS } = require("./technicalHealth.service");
const { runBatch: runSearchConsoleInspection } = require("./searchConsoleInspection.service");

/**
 * Rotina diária (cron da Vercel):
 * 1. publica os posts agendados cuja data já chegou, disparando o email, o LinkedIn e o IndexNow do post
 * 2. continua envios que ficaram "enviando" (lote não coube no tempo)
 * 3. coleta o desempenho do Google (GA4 e Search Console), se configurado (PERF-01)
 *    e mede no PageSpeed 1–2 URLs do rodízio semanal, se houver chave (PERF-05)
 * 4. manda ao admin o resumo do que precisa de atenção (alerts.service)
 */
async function runDailyJobs(now = new Date()) {
  const startedAt = Date.now();
  const summary = { published: [], linkedin: [], resumed: [], errors: [] };

  const due = await BlogPost.find({
    status: "planned",
    deletedAt: null,
    plannedAt: { $lte: now },
  }).sort({ plannedAt: 1 });

  for (const post of due) {
    try {
      post.status = "published";
      post.published = true;
      post.publishedAt = now;
      post.contentUpdatedAt = now; // primeira publicação: data de conteúdo = publicação
      await post.save();
      summary.published.push(post.title);
    } catch (err) {
      summary.errors.push(`publicar "${post.title}": ${err.message}`);
      continue;
    }

    // Falha no email ou no LinkedIn não desfaz a publicação; o aviso fica em
    // Envios e o LinkedIn pode ser repetido pelo editor do post
    await Promise.all([
      notifyNewPost(post).catch((err) => {
        summary.errors.push(`email de "${post.title}": ${err.message}`);
      }),
      post.linkedin?.enabled &&
        shareArticle(post._id)
          .then((r) => r && summary.linkedin.push(post.title))
          .catch((err) => {
            summary.errors.push(`LinkedIn de "${post.title}": ${err.message}`);
          }),
      pingPost(post),
    ]);
  }

  // 1a. Comentário do LinkedIn que falhou com o post já no ar (últimos 3 dias):
  // tenta de novo só o comentário. Nunca cria post novo no LinkedIn.
  try {
    const comments = await retryFailedComments(now);
    summary.linkedinComments = comments.retried;
    summary.errors.push(...comments.errors);
  } catch (err) {
    summary.errors.push(`LinkedIn (novas tentativas de comentário): ${err.message}`);
  }

  // 1b. Resumo semanal da newsletter (só no modo "semanal" e no dia escolhido).
  // Depois da publicação, para o post agendado para hoje já entrar no resumo.
  try {
    summary.digest = (await runWeeklyDigest(now)).status;
  } catch (err) {
    summary.digest = "falhou";
    summary.errors.push(`resumo semanal: ${err.message}`);
  }

  if (isMailerConfigured()) {
    const stuck = await Campaign.find({ status: "sending" });
    for (const campaign of stuck) {
      try {
        await processCampaign(campaign);
        summary.resumed.push(campaign.subject);
      } catch (err) {
        summary.errors.push(`envio "${campaign.subject}": ${err.message}`);
      }
    }
  }

  // 3. Coleta do GA4 e do Search Console. Falha aqui vira erro da rotina (e alerta
  // da SEC-07), mas nunca impede o resto. Sem credencial, a etapa é pulada com aviso.
  try {
    const google = await collectPerformance({ now });
    summary.google = google.status;
    for (const e of google.errors) summary.errors.push(`Google: ${e}`);
  } catch (err) {
    summary.google = "falhou";
    summary.errors.push(`Google: ${err.message}`);
  }

  // 3b. PageSpeed (PERF-05): só começa uma medição se ela couber inteira no prazo
  // contado do início da rotina, para a função ficar abaixo dos 60 s da Vercel
  try {
    const psi = await runPageSpeed({ now, deadline: startedAt + BUDGET_MS });
    summary.pagespeed = psi.status;
    for (const e of psi.errors) summary.errors.push(`PageSpeed: ${e}`);
  } catch (err) {
    summary.pagespeed = "falhou";
    summary.errors.push(`PageSpeed: ${err.message}`);
  }

  // 3c. Inspeção de URL do Search Console: um lote por dia (teto GSC_INSPECTION_LIMIT),
  // com o resto do orçamento de tempo; o cursor no banco retoma no dia seguinte.
  try {
    const gsc = await runSearchConsoleInspection({ deadline: startedAt + BUDGET_MS + 10_000 });
    summary.searchConsole = gsc.status;
    summary.searchConsoleChecked = gsc.checked;
    if (gsc.errors.length) summary.errors.push(`Search Console (inspeção): ${gsc.errors.length} URL(s) com erro, ex.: ${gsc.errors[0]}`);
  } catch (err) {
    summary.searchConsole = "falhou";
    summary.errors.push(`Search Console (inspeção): ${err.message}`);
  }

  // 4. Resumo de pendências por email para o admin, só se houver alguma (SEC-07)
  try {
    const alerts = await collectAlerts(summary, now);
    summary.alerts = alerts.length;
    summary.alertEmail = await sendAlerts(alerts);
  } catch (err) {
    console.error("[CRON] alertas:", err.message);
  }

  console.log("[CRON]", JSON.stringify(summary));
  return summary;
}

module.exports = { runDailyJobs };
