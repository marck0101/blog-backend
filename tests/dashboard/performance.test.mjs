import { createRequire } from "node:module";
import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { api, asAdmin, createPost, daysFromToday, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { collectPerformance, resetWarning } = require("../../app/services/google/collect");
const { fetchGa4Pages } = require("../../app/services/google/analytics");
const { clearTokenCache } = require("../../app/services/google/serviceAccount");
const PerformanceDaily = require("../../app/models/performanceDaily.model");
const { runDailyJobs } = require("../../app/services/scheduler.service");

const published = { status: "published", published: true, publishedAt: new Date() };
const ga4Row = (day, pagePath, views, extra = {}) => ({ day, pagePath, views, sessions: views, users: views, engagementSeconds: views * 10, keyEvents: 0, leads: 0, ...extra });

// Cliente falso: nenhuma chamada ao Google
const fakeClient = ({ ga4 = [], gsc = [] } = {}) => ({ ga4: vi.fn(async () => ga4), gsc: vi.fn(async () => gsc) });

describe("coleta do Google (PERF-01)", () => {
  it("sem credencial: não roda, avisa uma vez e não quebra", async () => {
    resetWarning();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = await collectPerformance({ env: {} });
    const b = await collectPerformance({ env: {} });
    expect(a.status).toBe("desligado");
    expect(b.status).toBe("desligado");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await PerformanceDaily.countDocuments()).toBe(0);
  });

  it("a rotina diária segue sem credencial e informa 'desligado'", async () => {
    resetWarning();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const summary = await runDailyJobs();
    expect(summary.google).toBe("desligado");
    expect(summary.errors).toEqual([]);
  });

  it("grava por dia × fonte × página e rodar duas vezes não duplica (upsert)", async () => {
    const day = daysFromToday(-1);
    const client = fakeClient({
      ga4: [ga4Row(day, "/blog/meu-post", 10), ga4Row(day, "/", 5)],
      gsc: [{ day, pagePath: "/blog/meu-post", clicks: 2, impressions: 40, ctr: 0.05, position: 8.5 }],
    });
    const post = await createPost({ ...published, slug: "meu-post" });

    await collectPerformance({ client });
    await collectPerformance({ client });

    expect(await PerformanceDaily.countDocuments()).toBe(3);
    const doc = await PerformanceDaily.findOne({ source: "ga4", pagePath: "/blog/meu-post" }).lean();
    expect(String(doc.post)).toBe(String(post._id));
    expect(doc.views).toBe(10);
    const home = await PerformanceDaily.findOne({ pagePath: "/" }).lean();
    expect(home.post).toBeNull();

    // O GA4 revisa o número: a segunda coleta atualiza o mesmo documento
    client.ga4.mockResolvedValue([ga4Row(day, "/blog/meu-post", 12)]);
    await collectPerformance({ client });
    expect(await PerformanceDaily.countDocuments({ source: "ga4", pagePath: "/blog/meu-post" })).toBe(1);
    expect((await PerformanceDaily.findOne({ source: "ga4", pagePath: "/blog/meu-post" }).lean()).views).toBe(12);
  });

  it("slug antigo (previousSlugs) aponta para o post atual", async () => {
    const post = await createPost({ ...published, slug: "slug-novo", previousSlugs: ["slug-velho"] });
    const day = daysFromToday(-1);
    await collectPerformance({ client: fakeClient({ ga4: [ga4Row(day, "/blog/slug-velho", 3), ga4Row(day, "/blog/nao-existe", 1)] }) });
    const old = await PerformanceDaily.findOne({ pagePath: "/blog/slug-velho" }).lean();
    expect(String(old.post)).toBe(String(post._id));
    expect((await PerformanceDaily.findOne({ pagePath: "/blog/nao-existe" }).lean()).post).toBeNull();
  });

  it("uma fonte que falha não impede a outra, e o erro vai para o alerta da rotina", async () => {
    const day = daysFromToday(-1);
    const client = fakeClient({ gsc: [{ day, pagePath: "/", clicks: 1, impressions: 2, ctr: 0.5, position: 3 }] });
    client.ga4.mockRejectedValue(new Error("403"));
    const res = await collectPerformance({ client });
    expect(res.status).toBe("parcial");
    expect(res.errors[0]).toContain("GA4");
    expect(await PerformanceDaily.countDocuments({ source: "gsc" })).toBe(1);
  });

  it("cliente do GA4 lê as respostas da API com token da conta de serviço (fetch simulado)", async () => {
    clearTokenCache();
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const env = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: "sa@teste.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    });
    const calls = [];
    vi.stubGlobal("fetch", async (url, init) => {
      calls.push(String(url));
      const json = (b) => ({ ok: true, json: async () => b });
      if (String(url).includes("oauth2")) return json({ access_token: "tk", expires_in: 3600 });
      const events = JSON.parse(init.body).dimensionFilter;
      const ev = (page, name, value) => ({ dimensionValues: [{ value: "20261130" }, { value: page }, { value: name }], metricValues: [{ value }] });
      return json({
        rows: events
          ? [ev("/blog/a", "generate_lead", "2"), ev("/blog/a", "newsletter_cta_click", "9"), ev("/blog/a", "newsletter_form_start", "4"), ev("/", "newsletter_cta_click", "3"), ev("/blog/a", "outro_evento", "50")]
          : [{ dimensionValues: [{ value: "20261130" }, { value: "/blog/a" }], metricValues: ["7", "5", "4", "90", "1"].map((value) => ({ value })) }],
      });
    });
    try {
      const rows = await fetchGa4Pages({ propertyId: "123", startDate: "2026-11-30", endDate: "2026-11-30" });
      expect(rows).toEqual([
        { day: "2026-11-30", pagePath: "/blog/a", views: 7, sessions: 5, users: 4, engagementSeconds: 90, keyEvents: 1, ctaClicks: 9, formStarts: 4, leads: 2 },
        // Página só com evento do funil (sem linha nas métricas gerais) também entra
        { day: "2026-11-30", pagePath: "/", views: 0, sessions: 0, users: 0, engagementSeconds: 0, keyEvents: 0, ctaClicks: 3, formStarts: 0, leads: 0 },
      ]);
      expect(calls.some((u) => u.includes("properties/123:runReport"))).toBe(true);
    } finally {
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON = env;
      clearTokenCache();
    }
  });
});

describe("GET /api/dashboard/performance (PERF-02)", () => {
  it("sem sessão: 401", async () => {
    expect((await api().get("/api/dashboard/performance")).status).toBe(401);
  });

  it("período inválido: 400", async () => {
    const admin = await asAdmin();
    expect((await admin.get("/api/dashboard/performance?days=7")).status).toBe(400);
  });

  it("sem dados: resposta vazia coerente, ultimaColeta nula", async () => {
    const admin = await asAdmin();
    const res = await admin.get("/api/dashboard/performance");
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(30);
    expect(res.body.ultimaColeta).toBeNull();
    expect(res.body.porPost).toEqual([]);
    expect(res.body.resumo.atual.views).toBe(0);
    expect(res.body.resumo.anterior.views).toBe(0);
    expect(res.body.porCategoria.every((c) => c.views === 0 && c.posts === 0)).toBe(true);
  });

  it("agrega por categoria e por post, compara com o período anterior e lista post sem dados do Google", async () => {
    const admin = await asAdmin();
    const a = await createPost({ ...published, title: "Post A", slug: "a", category: "tecnologia" });
    const b = await createPost({ ...published, title: "Post B", slug: "b", category: "tecnologia" });
    await createPost({ ...published, title: "Sem Google", slug: "sem-google", category: "design" });
    await createPost({ title: "Rascunho", slug: "rascunho", category: "design" });

    const recent = daysFromToday(-2);
    const older = daysFromToday(-40); // período anterior dos 30 dias
    const client = fakeClient({
      ga4: [ga4Row(recent, "/blog/a", 10), ga4Row(recent, "/blog/b", 4), ga4Row(recent, "/", 6), ga4Row(older, "/blog/a", 5)],
      gsc: [
        { day: recent, pagePath: "/blog/a", clicks: 3, impressions: 100, ctr: 0.03, position: 10 },
        { day: recent, pagePath: "/blog/b", clicks: 1, impressions: 100, ctr: 0.01, position: 20 },
      ],
    });
    // Coleta com "agora" recuado para as datas caberem na janela de reprocessamento
    await PerformanceDaily.deleteMany({});
    await collectPerformance({ client, days: 60 });

    await models.PostDailyStat.create([
      { post: a._id, day: recent, views: 7, favorites: 2 },
      { post: a._id, day: daysFromToday(-3), views: 3, favorites: 1 },
      { post: b._id, day: recent, views: 1 },
    ]);

    const res = await admin.get("/api/dashboard/performance?days=30");
    expect(res.status).toBe(200);
    const { resumo, porCategoria, porPost, ultimaColeta } = res.body;

    // Resumo: inclui a home (sem post); anterior só tem os 5 do dia antigo
    expect(resumo.atual.views).toBe(20);
    expect(resumo.anterior.views).toBe(5);
    expect(resumo.atual.clicks).toBe(4);
    expect(resumo.atual.impressions).toBe(200);
    expect(resumo.atual.position).toBe(15); // ponderada por impressões
    expect(resumo.atual.leituras).toBe(11);
    expect(resumo.atual.favoritos).toBe(3);
    expect(ultimaColeta).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    // Por post: só publicados, com zeros para quem não tem dados do Google
    expect(porPost.map((p) => p.slug)).toEqual(["a", "b", "sem-google"]);
    const pa = porPost[0];
    expect(pa).toMatchObject({ views: 10, clicks: 3, leituras: 10, favoritos: 3 });
    expect(porPost[2]).toMatchObject({ views: 0, clicks: 0, impressions: 0, leituras: 0 });

    // Por categoria: soma dos posts (a home não entra)
    const tec = porCategoria.find((c) => c.category === "tecnologia");
    expect(tec).toMatchObject({ posts: 2, views: 14, clicks: 4, leituras: 11, favoritos: 3 });
    expect(porCategoria.find((c) => c.category === "design")).toMatchObject({ posts: 1, views: 0 });
  });

  it("90 dias enxerga o que 30 dias não alcança", async () => {
    const admin = await asAdmin();
    await createPost({ ...published, slug: "a" });
    await collectPerformance({ client: fakeClient({ ga4: [ga4Row(daysFromToday(-60), "/blog/a", 9)] }), days: 80 });
    expect((await admin.get("/api/dashboard/performance?days=30")).body.resumo.atual.views).toBe(0);
    expect((await admin.get("/api/dashboard/performance?days=90")).body.resumo.atual.views).toBe(9);
  });
});
