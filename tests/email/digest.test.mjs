import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api, asAdmin, createPost, models, transporter } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const service = require("../../app/services/campaign.service");
const { runWeeklyDigest, weekdayOf, subjectFor } = require("../../app/services/digest.service");
const { runDailyJobs } = require("../../app/services/scheduler.service");
const NewsletterSettings = require("../../app/models/newsletterSettings.model");
const { dayKey } = require("../../app/utils/dates");
const { SITE_URL } = require("../../app/config/urls");
const { Campaign, Subscriber, BlogPost } = models;

// Resumo semanal e limite de 1 e-mail automático por dia (P-20261207-08 item b).
// Transporter simulado: nenhum e-mail sai de verdade.

const mailsTo = (email) => transporter.sendMail.mock.calls.map((c) => c[0]).filter((m) => m.to === email);
const hrefs = (html) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
// Envio rastreado: o href é o redirecionador (/api/t/c/...?u=<destino>); vale o destino
const target = (href) => (href.includes("/api/t/c/") ? new URL(href).searchParams.get("u") : href);
const blogLinks = (html) => [...new Set(hrefs(html).map(target).filter((h) => h.startsWith(`${SITE_URL}/blog/`)))];
const hoursAgo = (h, from = new Date()) => new Date(from.getTime() - h * 3600_000);

const semanal = (over = {}) =>
  NewsletterSettings.create({ key: "newsletter", mode: "semanal", digestWeekday: weekdayOf(dayKey()), ...over });

let env;
beforeEach(() => {
  env = { GMAIL_USER: process.env.GMAIL_USER, GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD };
  Object.assign(process.env, { GMAIL_USER: "blog@teste.dev", GMAIL_APP_PASSWORD: "x" });
});
afterEach(() => Object.assign(process.env, env));

describe("limite de 1 e-mail automático por dia por assinante", () => {
  it("dois posts no mesmo dia (modo post) geram 1 envio: o segundo aviso pula quem já recebeu", async () => {
    await Subscriber.create({ email: "leitor@x.dev", categories: ["tecnologia"] });
    const a = await createPost({ title: "Primeiro post do dia", status: "published", published: true });
    const b = await createPost({ title: "Segundo post do dia", status: "published", published: true });

    await service.notifyNewPost(a);
    const second = await service.notifyNewPost(b);

    expect(mailsTo("leitor@x.dev")).toHaveLength(1);
    expect(second.recipients[0].status).toBe("skipped");
    expect(second.recipients[0].error).toBe(service.DAILY_LIMIT_ERROR);
    expect(second.stats().skipped).toBe(1);
    expect(second.status).toBe("sent"); // nada pendente: não fica "enviando" para sempre
  });

  it("trava atômica: 10 tentativas ao mesmo tempo, só 1 pega a vaga do dia", async () => {
    const sub = await Subscriber.create({ email: "corrida@x.dev" });
    const day = dayKey();
    const results = await Promise.all(Array.from({ length: 10 }, () => service.claimDailySlot(sub._id, day)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await Subscriber.findById(sub._id)).lastAutoEmailDay).toBe(day);
  });

  it("vaga volta se o envio falhar (o próximo envio automático do dia ainda sai)", async () => {
    await Subscriber.create({ email: "falha@x.dev", categories: ["tecnologia"] });
    transporter.sendMail.mockRejectedValueOnce(new Error("SMTP fora"));
    const a = await createPost({ title: "Post que falhou", status: "published", published: true });
    const b = await createPost({ title: "Post que saiu", status: "published", published: true });

    const first = await service.notifyNewPost(a);
    expect(first.recipients[0].status).toBe("failed");
    const second = await service.notifyNewPost(b);
    expect(second.recipients[0].status).toBe("sent");
  });

  it("no dia seguinte o assinante volta a receber", async () => {
    await Subscriber.create({ email: "ontem@x.dev", categories: ["tecnologia"], lastAutoEmailDay: "2000-01-01" });
    const post = await createPost({ status: "published", published: true });
    const notice = await service.notifyNewPost(post);
    expect(notice.recipients[0].status).toBe("sent");
  });

  it("envio manual (custom) não usa nem respeita a vaga do dia", async () => {
    const sub = await Subscriber.create({ email: "manual@x.dev", lastAutoEmailDay: dayKey() });
    const campaign = await Campaign.create({ subject: "Envio manual", content: "<p>Oi</p>", audience: { type: "all" } });
    await service.processCampaign(campaign);
    expect(mailsTo("manual@x.dev")).toHaveLength(1);
    expect((await Subscriber.findById(sub._id)).lastAutoEmailDay).toBe(dayKey());
  });
});

describe("modo semanal: resumo em vez de aviso por post", () => {
  it("aviso por post não é criado nem enviado no modo semanal", async () => {
    await semanal();
    await Subscriber.create({ email: "leitor@x.dev", categories: ["tecnologia"] });
    const post = await createPost({ status: "published", published: true });
    expect(await service.notifyNewPost(post)).toBeNull();
    expect(await Campaign.countDocuments({ kind: "post-notification" })).toBe(0);
    expect(mailsTo("leitor@x.dev")).toHaveLength(0);
  });

  it("dois posts agendados para o mesmo dia: a rotina diária manda 1 resumo com os 2 links e UTM do padrão", async () => {
    await semanal({ digestSubject: "Resumo: {titulo}" });
    await Subscriber.create({ email: "leitor@x.dev", categories: ["tecnologia"] });
    const now = new Date();
    await createPost({ title: "Agendado um", status: "planned", plannedAt: hoursAgo(2, now) });
    await createPost({ title: "Agendado dois", status: "planned", plannedAt: hoursAgo(1, now) });

    const summary = await runDailyJobs(now);
    await runDailyJobs(now); // cron repetido no mesmo dia

    expect(summary.digest).toBe("enviado");
    const mails = mailsTo("leitor@x.dev");
    expect(mails).toHaveLength(1);
    expect(await Campaign.countDocuments({ kind: "digest" })).toBe(1);
    expect(mails[0].subject).toMatch(/^Resumo: Agendado (um|dois)$/);

    const day = dayKey(now);
    const links = blogLinks(mails[0].html);
    expect(links).toHaveLength(2);
    links.forEach((href, i) => {
      const p = Object.fromEntries(new URL(href).searchParams);
      expect(p).toMatchObject({
        utm_source: "newsletter",
        utm_medium: "email",
        utm_campaign: `newsletter-semana-${day}`,
        utm_content: `link-${i + 1}`,
      });
    });
  });

  it("até 3 links (o configurado), os mais recentes primeiro", async () => {
    await semanal({ digestLinks: 3 });
    await Subscriber.create({ email: "leitor@x.dev", categories: ["tecnologia"] });
    for (let i = 1; i <= 4; i++) {
      await createPost({ title: `Post ${i} da semana`, status: "published", published: true, publishedAt: hoursAgo(10 - i) });
    }
    const result = await runWeeklyDigest();
    expect(result.status).toBe("enviado");
    expect(result.posts).toHaveLength(3);
    const titles = (await BlogPost.find({ slug: { $in: result.posts } }).lean()).map((p) => p.title);
    expect(titles.sort()).toEqual(["Post 2 da semana", "Post 3 da semana", "Post 4 da semana"]);
  });

  it("só 1 post novo: completa com o anterior para fechar 2 links", async () => {
    await semanal();
    await Subscriber.create({ email: "leitor@x.dev", categories: ["tecnologia"] });
    await createPost({ title: "Post antigo", status: "published", published: true, publishedAt: hoursAgo(24 * 30) });
    await createPost({ title: "Post novo", status: "published", published: true, publishedAt: hoursAgo(3) });
    const result = await runWeeklyDigest();
    expect(result.posts).toHaveLength(2);
    expect(blogLinks(mailsTo("leitor@x.dev")[0].html)).toHaveLength(2);
  });

  it("sem post novo na semana: não manda nada", async () => {
    await semanal();
    await Subscriber.create({ email: "leitor@x.dev", categories: ["tecnologia"] });
    await createPost({ title: "Post antigo", status: "published", published: true, publishedAt: hoursAgo(24 * 30) });
    expect((await runWeeklyDigest()).status).toBe("sem-posts-novos");
    expect(await Campaign.countDocuments({ kind: "digest" })).toBe(0);
  });

  it("fora do dia escolhido e no modo post: não faz nada", async () => {
    await semanal({ digestWeekday: (weekdayOf(dayKey()) + 1) % 7 });
    await createPost({ status: "published", published: true, publishedAt: hoursAgo(1) });
    expect((await runWeeklyDigest()).status).toBe("fora-do-dia");
    await NewsletterSettings.updateOne({ key: "newsletter" }, { mode: "post" });
    expect((await runWeeklyDigest()).status).toBe("modo-post");
  });

  it("post com aviso desligado (emailNotify false) não entra no resumo", async () => {
    await semanal();
    await Subscriber.create({ email: "leitor@x.dev", categories: ["tecnologia"] });
    await createPost({ title: "Fora do resumo", status: "published", published: true, publishedAt: hoursAgo(1), emailNotify: false });
    expect((await runWeeklyDigest()).status).toBe("sem-posts-novos");
  });

  it("assunto: {titulo} vira o título do primeiro post", () => {
    expect(subjectFor("Novo: {titulo}", [{ title: "Medir leads" }])).toBe("Novo: Medir leads");
    expect(subjectFor("Resumo fixo", [{ title: "X" }])).toBe("Resumo fixo");
  });
});

describe("painel: /api/newsletter/settings", () => {
  it("sem login: 401", async () => {
    expect((await api().get("/api/newsletter/settings")).status).toBe(401);
    expect((await api().patch("/api/newsletter/settings").send({ mode: "semanal" })).status).toBe(401);
  });

  it("lê o padrão e salva modo, assunto, dia e links", async () => {
    const admin = await asAdmin();
    const before = await admin.get("/api/newsletter/settings");
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ mode: "post", digestWeekday: 5, digestLinks: 3 });

    const res = await admin
      .patch("/api/newsletter/settings")
      .send({ mode: "semanal", digestSubject: "Toda sexta: {titulo}", digestWeekday: 1, digestLinks: 2 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mode: "semanal", digestSubject: "Toda sexta: {titulo}", digestWeekday: 1, digestLinks: 2 });
  });

  it("recusa campo desconhecido, modo inválido e mais de 3 links", async () => {
    const admin = await asAdmin();
    for (const body of [{ hack: true }, { mode: "diario" }, { digestLinks: 5 }, { digestSubject: "oi" }, {}]) {
      expect((await admin.patch("/api/newsletter/settings").send(body)).status).toBe(422);
    }
  });
});
