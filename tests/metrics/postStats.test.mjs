import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { createPost, daysFromToday, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const stats = require("../../app/services/postStats.service");

const DAY = 86400000;
const ago = (d) => new Date(Date.now() - d * DAY);
const published = (extra) => createPost({ published: true, status: "published", publishedAt: ago(60), ...extra });
const today = () => daysFromToday(0);

describe("recordEvent", () => {
  it("view, favorite e share somam no post e no dia", async () => {
    const post = await createPost({ slug: "r1" });
    expect(await stats.recordEvent(post._id, "view")).toBe(true);
    expect(await stats.recordEvent(post._id, "view")).toBe(true);
    expect(await stats.recordEvent(post._id, "favorite")).toBe(true);
    expect(await stats.recordEvent(post._id, "share", "whatsapp")).toBe(true);
    expect(await stats.recordEvent(post._id, "share_visit", "whatsapp")).toBe(true);

    const p = await models.BlogPost.findById(post._id).lean();
    expect(p).toMatchObject({ views: 2, favorites: 1, shares: 1 });
    const d = await models.PostDailyStat.findOne({ post: post._id, day: today() }).lean();
    expect(d.views).toBe(2);
    expect(d.favorites).toBe(1);
    expect(d.shares.whatsapp).toBe(1);
    expect(d.shareVisits.whatsapp).toBe(1);
  });

  it("unfavorite nunca deixa o total abaixo de zero, mas registra no dia", async () => {
    const post = await createPost({ slug: "r2", favorites: 0 });
    expect(await stats.recordEvent(post._id, "unfavorite")).toBe(true);
    expect((await models.BlogPost.findById(post._id).lean()).favorites).toBe(0);
    expect((await models.PostDailyStat.findOne({ post: post._id }).lean()).unfavorites).toBe(1);

    await models.BlogPost.updateOne({ _id: post._id }, { favorites: 2 });
    await stats.recordEvent(post._id, "unfavorite");
    expect((await models.BlogPost.findById(post._id).lean()).favorites).toBe(1);
  });

  it("canal desconhecido ou tipo inválido: false e nada gravado", async () => {
    const post = await createPost({ slug: "r3" });
    expect(await stats.recordEvent(post._id, "share", "orkut")).toBe(false);
    expect(await stats.recordEvent(post._id, "share_visit", undefined)).toBe(false);
    expect(await stats.recordEvent(post._id, "explodir")).toBe(false);
    expect(await models.PostDailyStat.countDocuments()).toBe(0);
    expect((await models.BlogPost.findById(post._id).lean()).shares || 0).toBe(0);
  });

  it("corrida no upsert (chave duplicada) tenta de novo; outro erro sobe", async () => {
    const post = await createPost({ slug: "r4" });
    const real = models.PostDailyStat.updateOne.bind(models.PostDailyStat);
    const spy = vi.spyOn(models.PostDailyStat, "updateOne");
    spy.mockImplementationOnce(() => Promise.reject(Object.assign(new Error("dup"), { code: 11000 })));
    spy.mockImplementationOnce((...args) => real(...args));
    expect(await stats.recordEvent(post._id, "view")).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);
    expect((await models.PostDailyStat.findOne({ post: post._id }).lean()).views).toBe(1);

    spy.mockImplementationOnce(() => Promise.reject(new Error("caiu")));
    await expect(stats.recordEvent(post._id, "view")).rejects.toThrow("caiu");
  });
});

describe("viewsSince", () => {
  it("soma leituras por post só dentro do período e ordena", async () => {
    const a = await createPost({ slug: "v1" });
    const b = await createPost({ slug: "v2" });
    await models.PostDailyStat.create([
      { post: a._id, day: daysFromToday(0), views: 2 },
      { post: a._id, day: daysFromToday(-6), views: 3 },
      { post: a._id, day: daysFromToday(-7), views: 100 }, // fora de "últimos 7 dias"
      { post: b._id, day: daysFromToday(-1), views: 9 },
      { post: b._id, day: daysFromToday(-2), views: 0, favorites: 1 },
    ]);
    const rows = await stats.viewsSince(7);
    expect(rows.map((r) => [String(r._id), r.views])).toEqual([
      [String(b._id), 9],
      [String(a._id), 5],
    ]);
  });
});

describe("weeklyHighlights", () => {
  it("forçados primeiro, depois os mais lidos; fixados, ocultos, rascunhos e lixeira ficam de fora", async () => {
    const forced = await published({ slug: "forcado", highlight: "force", publishedAt: ago(30) });
    const top = await published({ slug: "top" });
    const second = await published({ slug: "segundo" });
    const hidden = await published({ slug: "oculto", highlight: "hide" });
    const pinned = await published({ slug: "fixado", pinnedOrder: 1 });
    const draft = await createPost({ slug: "rascunho", published: false });
    const trashed = await published({ slug: "lixeira", deletedAt: new Date() });
    const day = daysFromToday(-1);
    await models.PostDailyStat.create([
      { post: forced._id, day, views: 1 },
      { post: top._id, day, views: 50 },
      { post: second._id, day, views: 20 },
      { post: hidden._id, day, views: 999 },
      { post: pinned._id, day, views: 999 },
      { post: draft._id, day, views: 999 },
      { post: trashed._id, day, views: 999 },
    ]);

    const result = await stats.weeklyHighlights();
    expect(result.map((r) => [r.post.slug, r.reason, r.views7d])).toEqual([
      ["forcado", "force", 1],
      ["top", "auto", 50],
      ["segundo", "auto", 20],
    ]);
  });

  it("respeita o limite e o select de campos", async () => {
    const a = await published({ slug: "a" });
    const b = await published({ slug: "b" });
    await models.PostDailyStat.create([
      { post: a._id, day: today(), views: 5 },
      { post: b._id, day: today(), views: 3 },
    ]);
    const result = await stats.weeklyHighlights({ limit: 1, fields: "slug" });
    expect(result).toHaveLength(1);
    expect(result[0].post.slug).toBe("a");
    expect(result[0].post.title).toBeUndefined();
  });

  it("forçados preenchendo o limite: não consulta o ranking de candidatos; forçado sem leitura tem 0", async () => {
    await published({ slug: "f1", highlight: "force" });
    await published({ slug: "f2", highlight: "force" });
    const result = await stats.weeklyHighlights({ limit: 2 });
    expect(result.map((r) => [r.reason, r.views7d])).toEqual([
      ["force", 0],
      ["force", 0],
    ]);
  });

  it("sem leituras e sem forçados: lista vazia", async () => {
    await published({ slug: "quieto" });
    expect(await stats.weeklyHighlights()).toEqual([]);
  });
});

describe("contentPerformance", () => {
  it("sem posts publicados: lista vazia com os dias do período", async () => {
    const r = await stats.contentPerformance(7);
    expect(r.days).toBe(7);
    expect(r.dayKeys).toHaveLength(7);
    expect(r.dayKeys[6]).toBe(today());
    expect(r.posts).toEqual([]);
  });

  it("série diária por métrica, total do período e do período anterior", async () => {
    const post = await published({ slug: "serie", title: "Série", publishedAt: ago(30) });
    await models.PostDailyStat.create([
      { post: post._id, day: daysFromToday(0), views: 4, favorites: 1, shares: { whatsapp: 2, x: 1 }, shareVisits: { whatsapp: 5 } },
      { post: post._id, day: daysFromToday(-6), views: 3 },
      { post: post._id, day: daysFromToday(-8), views: 10, shares: { copy: 1 } }, // período anterior
      { post: post._id, day: daysFromToday(-20), views: 99 }, // antes dos dois períodos
    ]);

    const { posts, dayKeys } = await stats.contentPerformance(7);
    expect(posts).toHaveLength(1);
    const row = posts[0];
    expect(row).toMatchObject({ slug: "serie", title: "Série", category: "tecnologia", season: null, newInPeriod: false });
    expect(row.metrics.views).toEqual({ series: [3, 0, 0, 0, 0, 0, 4], total: 7, previous: 10 });
    expect(row.metrics.favorites).toEqual({ series: [0, 0, 0, 0, 0, 0, 1], total: 1, previous: 0 });
    expect(row.metrics.shares).toEqual({ series: [0, 0, 0, 0, 0, 0, 3], total: 3, previous: 1 });
    expect(row.metrics.shareVisits.total).toBe(5);
    expect(dayKeys[0]).toBe(daysFromToday(-6));
  });

  it("dias antes da publicação vêm como null e o post novo é marcado", async () => {
    const post = await published({ slug: "novo", publishedAt: ago(2) });
    await models.PostDailyStat.create({ post: post._id, day: today(), views: 1 });
    const [row] = (await stats.contentPerformance(7)).posts;
    expect(row.metrics.views.series).toEqual([null, null, null, null, 0, 0, 1]);
    expect(row.newInPeriod).toBe(true);
  });

  it("leitura antes do publishedAt (data editada) conta mesmo assim", async () => {
    const post = await published({ slug: "editado", publishedAt: ago(1) });
    await models.PostDailyStat.create({ post: post._id, day: daysFromToday(-3), views: 2 });
    const [row] = (await stats.contentPerformance(7)).posts;
    expect(row.metrics.views.series[3]).toBe(2);
    expect(row.metrics.views.total).toBe(2);
  });

  it("filtra por categoria, temporada e busca literal no título", async () => {
    await published({ slug: "a", title: "Guia de C++ (básico)", category: "tecnologia", season: "t1" });
    await published({ slug: "b", title: "Outro assunto", category: "marketing", season: "t1" });
    await published({ slug: "c", title: "Rascunho C++", published: false });

    expect((await stats.contentPerformance(7, { category: "marketing" })).posts.map((p) => p.slug)).toEqual(["b"]);
    expect((await stats.contentPerformance(7, { season: "t1" })).posts.map((p) => p.slug).sort()).toEqual(["a", "b"]);
    expect((await stats.contentPerformance(7, { search: "c++ (b" })).posts.map((p) => p.slug)).toEqual(["a"]);
    expect((await stats.contentPerformance(7, { search: "(a+)+$" })).posts).toEqual([]);
  });
});
