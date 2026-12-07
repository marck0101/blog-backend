import { createRequire } from "node:module";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, asAdmin, createPost, daysFromToday, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const EmailEvent = require("../../app/models/emailEvent.model");
const cache = require("../../app/utils/ttlCache");

const DAY = 86400000;
const ago = (d) => new Date(Date.now() - d * DAY);

async function seedOverview() {
  const post = await createPost({ slug: "p1", title: "Post 1", views: 50 });
  // Direto na coleção: createdAt/updatedAt controlados (inclui cancelados antigos sem unsubscribedAt)
  const sub = (email, extra) => ({
    email,
    status: "active",
    tier: "free",
    token: email,
    createdAt: ago(100),
    updatedAt: ago(100),
    unsubscribedAt: null,
    source: {},
    ...extra,
  });
  await models.Subscriber.collection.insertMany([
    sub("a@x.com", { tier: "member", createdAt: ago(2), source: { location: "home", utmSource: "newsletter" } }),
    sub("b@x.com", { createdAt: ago(10), source: { location: "post", post: "p1", referrer: "google.com", utmCampaign: "camp" } }),
    sub("c@x.com", { status: "unsubscribed", unsubscribedAt: ago(3), updatedAt: ago(3) }),
    sub("d@x.com", { status: "unsubscribed", updatedAt: ago(5) }), // legado: sem unsubscribedAt
    sub("e@x.com", { status: "unsubscribed", unsubscribedAt: ago(100), updatedAt: ago(1) }), // fora
    sub("f@x.com", { status: "unsubscribed", updatedAt: ago(100) }), // fora
    sub("g@x.com", {}),
    sub("h@x.com", { createdAt: ago(1), source: { location: "manual" } }),
  ]);

  const recipient = (email, extra = {}) => ({ email, status: "sent", ...extra });
  const c1 = await models.Campaign.create({
    subject: "Envio 1",
    status: "sent",
    tracking: true,
    startedAt: ago(5),
    recipients: [
      recipient("a@x.com", { openedAt: ago(4), clickedAt: ago(4) }),
      recipient("b@x.com", { openedAt: ago(4) }),
      recipient("c@x.com", { unsubscribedAt: ago(3) }),
      recipient("d@x.com", { status: "failed" }),
      recipient("g@x.com", { status: "pending" }),
    ],
  });
  await models.Campaign.create({ subject: "Sem rastreio", status: "sent", tracking: false, startedAt: ago(4), recipients: [recipient("a@x.com")] });
  const c3 = await models.Campaign.create({ subject: "Vazio", status: "draft", tracking: true, startedAt: ago(3), recipients: [] });
  await models.Campaign.create({ subject: "Antigo", status: "sent", tracking: true, startedAt: ago(90), recipients: [recipient("a@x.com")] });

  const sid = new mongoose.Types.ObjectId();
  await EmailEvent.create([
    { campaign: c1._id, subscriber: sid, type: "click", url: "https://x.com/a" },
    { campaign: c1._id, subscriber: sid, type: "click", url: "https://x.com/a" },
    { campaign: c1._id, subscriber: new mongoose.Types.ObjectId(), type: "click", url: "https://x.com/b" },
    { campaign: c1._id, subscriber: sid, type: "click", url: "https://x.com/robo", automated: true },
  ]);
  return { post, c1, c3 };
}

beforeEach(() => {
  cache.clear();
  cache.setTtl(0); // cache só nos testes que o exercitam
});
afterEach(() => {
  cache.setTtl(null);
  cache.clear();
});

describe("GET /api/metrics/overview", () => {
  it("só o admin vê", async () => {
    expect((await api().get("/api/metrics/overview")).status).toBe(401);
  });

  it("devolve audiência, origens e envios com o mesmo formato de sempre", async () => {
    const admin = await asAdmin();
    const { c1, c3 } = await seedOverview();
    const res = await admin.get("/api/metrics/overview");
    expect(res.status).toBe(200);
    const b = res.body;

    expect(Object.keys(b)).toEqual(["days", "since", "audience", "sources", "email"]);
    expect(b.days).toBe(30);
    expect(Object.keys(b.audience)).toEqual([
      "active", "members", "newSubscribers", "unsubscribed", "unsubscribedByReason", "netGrowth", "growthRate", "churnRate", "weekly",
    ]);
    // c e d: sem motivo gravado (anteriores ao campo)
    expect(b.audience.unsubscribedByReason).toEqual({ email: 0, painel: 0, limpeza: 0, "sem-registro": 2 });
    // ativos: a, b, g, h; membros: a; novos no período: a, b, h; cancelados no período: c, d
    expect(b.audience).toMatchObject({ active: 4, members: 1, newSubscribers: 3, unsubscribed: 2, netGrowth: 1 });
    expect(b.audience.growthRate).toBeCloseTo(1 / 3); // base inicial: 4 - 3 + 2 = 3
    expect(b.audience.churnRate).toBeCloseTo(2 / 3);
    expect(b.audience.weekly.reduce((n, w) => n + w.new, 0)).toBe(3);
    expect(b.audience.weekly.reduce((n, w) => n + w.unsubscribed, 0)).toBe(2);
    for (const w of b.audience.weekly) expect(Object.keys(w).sort()).toEqual(["new", "unsubscribed", "week"]);

    expect(b.sources.byChannel).toEqual(
      expect.arrayContaining([
        { key: "Email", count: 1 },
        { key: "Busca orgânica", count: 1 },
        { key: "Cadastro manual", count: 1 },
      ])
    );
    expect(b.sources.byLocation).toEqual(expect.arrayContaining([{ key: "home", count: 1 }, { key: "post", count: 1 }]));
    expect(b.sources.byUtmCampaign).toEqual([{ key: "camp", count: 1 }]);
    expect(b.sources.byPost).toEqual([{ slug: "p1", title: "Post 1", signups: 1, views: 50, conversionRate: 1 / 50 }]);

    // Só envios com rastreio dentro do período, mais recente primeiro
    expect(b.email.campaigns).toBe(2);
    expect(b.email.perCampaign.map((c) => c.subject)).toEqual(["Vazio", "Envio 1"]);
    expect(b.email.perCampaign[0]).toEqual({
      _id: String(c3._id),
      subject: "Vazio",
      kind: "custom",
      status: "draft",
      startedAt: c3.startedAt.toISOString(),
      delivered: 0,
      opened: 0,
      clicked: 0,
      unsubscribed: 0,
      openRate: null,
      clickRate: null,
      clickToOpenRate: null,
      unsubscribeRate: null,
    });
    expect(b.email.perCampaign[1]).toEqual({
      _id: String(c1._id),
      subject: "Envio 1",
      kind: "custom",
      status: "sent",
      startedAt: c1.startedAt.toISOString(),
      delivered: 3,
      opened: 2,
      clicked: 1,
      unsubscribed: 1,
      openRate: 2 / 3,
      clickRate: 1 / 3,
      clickToOpenRate: 1 / 2,
      unsubscribeRate: 1 / 3,
    });
    expect(Object.keys(b.email)).toEqual([
      "campaigns", "delivered", "opened", "clicked", "unsubscribed",
      "openRate", "clickRate", "clickToOpenRate", "unsubscribeRate", "perCampaign", "topLinks",
    ]);
    expect(b.email).toMatchObject({ delivered: 3, opened: 2, clicked: 1, unsubscribed: 1 });
    expect(b.email.topLinks).toEqual([
      { url: "https://x.com/a", clicks: 2, uniqueClicks: 1 },
      { url: "https://x.com/b", clicks: 1, uniqueClicks: 1 },
    ]);
  });

  it("calcula os envios no banco, sem carregar os destinatários", async () => {
    const admin = await asAdmin();
    await seedOverview();
    const find = vi.spyOn(models.Campaign, "find");
    const aggregate = vi.spyOn(models.Campaign, "aggregate");
    const res = await admin.get("/api/metrics/overview");
    expect(res.status).toBe(200);
    expect(res.body.email.campaigns).toBe(2);
    // Nada de find em envios (traria o array recipients); a conta vai por aggregate
    expect(find).not.toHaveBeenCalled();
    expect(aggregate).toHaveBeenCalledTimes(1);
  });

  it("respeita ?days e limita o intervalo", async () => {
    const admin = await asAdmin();
    await seedOverview();
    expect((await admin.get("/api/metrics/overview?days=1")).body.days).toBe(7);
    expect((await admin.get("/api/metrics/overview?days=9999")).body.days).toBe(365);
    const wide = (await admin.get("/api/metrics/overview?days=365")).body;
    expect(wide.email.campaigns).toBe(3); // inclui o de 90 dias atrás
  });
});

describe("GET /api/metrics/engagement", () => {
  async function seedEngagement() {
    const p1 = await createPost({ slug: "e1", title: "Post E1", favorites: 4, shares: 3, commentsCount: 2, published: true, status: "published" });
    const p2 = await createPost({ slug: "e2", title: "Post E2", published: true, status: "published" });
    const old = await createPost({ slug: "e3", title: "Post E3" });
    await models.PostDailyStat.create([
      { post: p1._id, day: daysFromToday(0), views: 5, favorites: 2, unfavorites: 1, shares: { whatsapp: 2, linkedin: 1 }, shareVisits: { whatsapp: 3 } },
      { post: p1._id, day: daysFromToday(-3), views: 2, shares: { whatsapp: 1 } },
      { post: p2._id, day: daysFromToday(-1), views: 7, favorites: 1, shareVisits: { x: 2 } },
      { post: old._id, day: daysFromToday(-60), views: 99, shares: { copy: 9 } },
    ]);
    await models.Comment.collection.insertMany([
      { createdAt: ago(1), isAuthor: false, status: "pending" },
      { createdAt: ago(1), isAuthor: false, status: "approved" },
      { createdAt: ago(1), isAuthor: false, status: "approved" },
      { createdAt: ago(1), isAuthor: true, status: "approved" },
      { createdAt: ago(60), isAuthor: false, status: "rejected" },
    ]);
    return { p1, p2 };
  }

  it("devolve totais, canais, posts e comentários com o mesmo formato de sempre", async () => {
    const admin = await asAdmin();
    const { p1, p2 } = await seedEngagement();
    const res = await admin.get("/api/metrics/engagement");
    expect(res.status).toBe(200);
    const b = res.body;
    expect(Object.keys(b)).toEqual(["days", "totals", "sharesByChannel", "visitsByChannel", "posts", "comments"]);
    expect(b.days).toBe(30);
    expect(b.totals).toEqual({ views: 14, favorites: 3, unfavorites: 1, shares: 4, shareVisits: 5 });
    expect(b.sharesByChannel).toEqual([
      { channel: "whatsapp", count: 3 },
      { channel: "linkedin", count: 1 },
    ]);
    expect(b.visitsByChannel).toEqual([
      { channel: "whatsapp", count: 3 },
      { channel: "x", count: 2 },
    ]);
    const byId = Object.fromEntries(b.posts.map((p) => [p.id, p]));
    expect(b.posts).toHaveLength(2);
    expect(b.posts[0].id).toBe(String(p1._id)); // 4 + 2 + 3 = 9 contra 0 + 1 + 2 = 3
    expect(byId[String(p1._id)]).toEqual({
      id: String(p1._id), title: "Post E1", slug: "e1", published: true,
      totalFavorites: 4, totalShares: 3, comments: 2,
      views: 7, favorites: 2, unfavorites: 1, shares: 4, shareVisits: 3,
    });
    expect(byId[String(p2._id)]).toEqual({
      id: String(p2._id), title: "Post E2", slug: "e2", published: true,
      totalFavorites: 0, totalShares: 0, comments: 0,
      views: 7, favorites: 1, unfavorites: 0, shares: 0, shareVisits: 2,
    });
    expect(b.comments).toEqual({ total: 3, pending: 1, approved: 2, rejected: 0 });
  });

  it("não carrega as linhas diárias para somar no Node", async () => {
    const admin = await asAdmin();
    await seedEngagement();
    const find = vi.spyOn(models.PostDailyStat, "find");
    expect((await admin.get("/api/metrics/engagement")).status).toBe(200);
    expect(find).not.toHaveBeenCalled();
  });

  it("período sem dados devolve zeros", async () => {
    const admin = await asAdmin();
    const res = await admin.get("/api/metrics/engagement?days=7");
    expect(res.body).toEqual({
      days: 7,
      totals: { views: 0, favorites: 0, unfavorites: 0, shares: 0, shareVisits: 0 },
      sharesByChannel: [],
      visitsByChannel: [],
      posts: [],
      comments: { total: 0, pending: 0, approved: 0, rejected: 0 },
    });
  });
});

describe("cache curto das rotas de métricas", () => {
  it("repete a resposta dentro do TTL, separa por query e volta a calcular depois", async () => {
    const admin = await asAdmin();
    cache.setTtl(60_000);
    await seedOverview();
    const first = await admin.get("/api/metrics/overview?days=30");
    await models.Subscriber.collection.insertOne({
      email: "novo@x.com", status: "active", tier: "free", token: "n", createdAt: new Date(), updatedAt: new Date(), source: {},
    });
    const second = await admin.get("/api/metrics/overview?days=30");
    expect(second.body).toEqual(first.body);
    expect(first.headers["x-cache"]).toBe("MISS");
    expect(second.headers["x-cache"]).toBe("HIT");

    // Outra query = outra entrada
    const other = await admin.get("/api/metrics/overview?days=60");
    expect(other.headers["x-cache"]).toBe("MISS");
    expect(other.body.audience.active).toBe(first.body.audience.active + 1);

    cache.clear();
    const fresh = await admin.get("/api/metrics/overview?days=30");
    expect(fresh.body.audience.active).toBe(first.body.audience.active + 1);
  });

  it("não guarda resposta sem login", async () => {
    cache.setTtl(60_000);
    expect((await api().get("/api/metrics/engagement")).status).toBe(401);
    const admin = await asAdmin();
    expect((await admin.get("/api/metrics/engagement")).headers["x-cache"]).toBe("MISS");
  });
});
