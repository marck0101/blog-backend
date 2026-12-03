import { createRequire } from "node:module";
import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { api, asAdmin, createPost, daysFromToday, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { collectPerformance, QUERY_WINDOW_DAYS } = require("../../app/services/google/collect");
const { fetchGscQueries } = require("../../app/services/google/searchConsole");
const { clearTokenCache } = require("../../app/services/google/serviceAccount");
const { buildQuaseLa, QUASE_LA } = require("../../app/services/performance.service");
const PerformanceDaily = require("../../app/models/performanceDaily.model");
const SearchQueryPage = require("../../app/models/searchQueryPage.model");
const { startOfDay } = require("../../app/utils/dates");

const published = { status: "published", published: true, publishedAt: new Date() };
const q = (query, pagePath, impressions, position, clicks = 0) => ({ query, pagePath, impressions, position, clicks, ctr: impressions ? clicks / impressions : 0 });

// Cliente falso: só a coleta de buscas × página, nenhuma chamada ao Google
const queriesClient = (rows) => ({ ga4: null, gsc: null, gscQueries: vi.fn(async () => rows) });

/** Liga a "credencial" só durante fn (o conteúdo não é validado por settings()) */
async function withGoogleEnv(fn) {
  const keys = ["GOOGLE_SERVICE_ACCOUNT_JSON", "GSC_SITE_URL"];
  const old = keys.map((k) => process.env[k]);
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = "{}";
  process.env.GSC_SITE_URL = "sc-domain:exemplo.com";
  try {
    return await fn();
  } finally {
    keys.forEach((k, i) => (process.env[k] = old[i]));
  }
}

describe("coleta das buscas × página (PERF-04)", () => {
  it("cliente do Search Console pede query × página e junta URLs da mesma página (fetch simulado)", async () => {
    clearTokenCache();
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const env = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: "sa@teste.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    });
    const payloads = [];
    vi.stubGlobal("fetch", async (url, init) => {
      const json = (b) => ({ ok: true, json: async () => b });
      if (String(url).includes("oauth2")) return json({ access_token: "tk", expires_in: 3600 });
      payloads.push(JSON.parse(init.body));
      return json({
        rows: [
          { keys: ["como fazer x", "https://blog.exemplo.com/blog/a"], clicks: 2, impressions: 100, position: 6 },
          { keys: ["como fazer x", "https://blog.exemplo.com/blog/a/"], clicks: 1, impressions: 300, position: 10 },
          { keys: ["outra busca", "https://blog.exemplo.com/blog/a"], clicks: 0, impressions: 10, position: 30 },
          { keys: ["", "https://blog.exemplo.com/"], clicks: 0, impressions: 5, position: 2 },
        ],
      });
    });
    try {
      const rows = await fetchGscQueries({ siteUrl: "sc-domain:exemplo.com", startDate: "2026-11-01", endDate: "2026-11-28" });
      expect(payloads[0]).toMatchObject({ dimensions: ["query", "page"], startDate: "2026-11-01", endDate: "2026-11-28" });
      expect(rows).toHaveLength(2);
      // /blog/a e /blog/a/ viram uma linha só: posição ponderada por impressões
      expect(rows[0]).toEqual({ query: "como fazer x", pagePath: "/blog/a", clicks: 3, impressions: 400, position: 9, ctr: 3 / 400 });
      expect(rows[1]).toMatchObject({ query: "outra busca", pagePath: "/blog/a", impressions: 10 });
    } finally {
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON = env;
      clearTokenCache();
    }
  });

  it("grava o retrato dos últimos 28 dias com o post (slug atual e antigo) e substitui na coleta seguinte", async () => {
    const post = await createPost({ ...published, slug: "novo", previousSlugs: ["velho"] });
    const client = queriesClient([q("busca 1", "/blog/novo", 80, 7), q("busca 2", "/blog/velho", 60, 9), q("busca 3", "/", 70, 5)]);

    const res = await collectPerformance({ client });
    expect(res).toMatchObject({ status: "ok", gscQueries: 3 });
    const range = client.gscQueries.mock.calls[0][0];
    expect(range).toEqual({ startDate: daysFromToday(-QUERY_WINDOW_DAYS), endDate: daysFromToday(-1) });

    const docs = await SearchQueryPage.find().sort({ query: 1 }).lean();
    expect(docs.map((d) => String(d.post))).toEqual([String(post._id), String(post._id), "null"]);
    expect(docs[0]).toMatchObject({ startDate: range.startDate, endDate: range.endDate, impressions: 80 });

    // Coleta seguinte: o que não voltou sai, o que voltou é atualizado (sem duplicar)
    client.gscQueries.mockResolvedValue([q("busca 1", "/blog/novo", 95, 6)]);
    await collectPerformance({ client, now: new Date(Date.now() + 1000) });
    const after = await SearchQueryPage.find().lean();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ query: "busca 1", impressions: 95, position: 6 });
  });

  it("se o Google falhar, o retrato anterior fica e a coleta fica 'parcial'", async () => {
    await createPost({ ...published, slug: "a" });
    const client = queriesClient([q("busca", "/blog/a", 80, 7)]);
    await collectPerformance({ client });
    client.gscQueries.mockRejectedValue(new Error("quota"));
    const res = await collectPerformance({ client, now: new Date(Date.now() + 1000) });
    expect(res.status).toBe("parcial");
    expect(res.errors[0]).toContain("Search Console (buscas)");
    expect(await SearchQueryPage.countDocuments()).toBe(1);
  });
});

describe("GET /api/dashboard/performance/quase-la (PERF-04)", () => {
  it("sem sessão: 401", async () => {
    expect((await api().get("/api/dashboard/performance/quase-la")).status).toBe(401);
  });

  it("sem credencial e sem coleta: desligado, lista vazia, sem erro", async () => {
    const admin = await asAdmin();
    const res = await admin.get("/api/dashboard/performance/quase-la");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ configurado: false, itens: [], janela: null, ultimaColeta: null });
    expect(res.body.limiares).toEqual({ posicaoMin: 4, posicaoMax: 20, impressoesMin: 50 });
  });

  it("aplica os limiares de posição (4–20) e impressões (50), junta o post e ordena por impressões", async () => {
    const admin = await asAdmin();
    const a = await createPost({ ...published, title: "Post A", slug: "a", category: "tecnologia" });
    await createPost({ ...published, title: "Post B", slug: "b-novo", previousSlugs: ["b"] });
    await createPost({ title: "Rascunho", slug: "rascunho" });
    await collectPerformance({
      client: queriesClient([
        q("pos 3.9", "/blog/a", 500, 3.9), // já está no topo: fora
        q("pos 4", "/blog/a", 60, 4), // limite inferior: dentro
        q("pos 20", "/blog/a", 200, 20, 2), // limite superior: dentro
        q("pos 20.1", "/blog/a", 900, 20.1), // longe demais: fora
        q("imp 49", "/blog/a", 49, 8), // poucas impressões: fora
        q("imp 50", "/blog/b", 50, 8), // limite de impressões: dentro, pelo slug antigo
        q("home", "/", 300, 8), // não é post: fora
        q("rascunho", "/blog/rascunho", 300, 8), // post fora do ar: fora
        q("sumiu", "/blog/nao-existe", 300, 8), // sem post: fora
      ]),
    });

    const res = await admin.get("/api/dashboard/performance/quase-la");
    expect(res.status).toBe(200);
    expect(res.body.itens.map((i) => i.query)).toEqual(["pos 20", "pos 4", "imp 50"]);
    expect(res.body.itens[0]).toMatchObject({
      pagePath: "/blog/a",
      impressions: 200,
      clicks: 2,
      position: 20,
      post: { _id: String(a._id), title: "Post A", slug: "a", category: "tecnologia" },
    });
    expect(res.body.itens[2].post.slug).toBe("b-novo");
    expect(res.body.janela).toEqual({ inicio: daysFromToday(-QUERY_WINDOW_DAYS), fim: daysFromToday(-1) });
    expect(res.body.ultimaColeta).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("os limiares são constantes nomeadas (impressões mínimas padrão 50) e respeitam o limite de itens", async () => {
    expect(QUASE_LA).toMatchObject({ POSICAO_MIN: 4, POSICAO_MAX: 20, IMPRESSOES_MIN: 50 });
    await createPost({ ...published, slug: "a" });
    await collectPerformance({ client: queriesClient([q("x", "/blog/a", 120, 5), q("y", "/blog/a", 90, 5), q("z", "/blog/a", 60, 5)]) });
    const out = await buildQuaseLa({ limits: { ...QUASE_LA, IMPRESSOES_MIN: 80, LIMITE: 1 } });
    expect(out.itens.map((i) => i.query)).toEqual(["x"]);
    expect(out.limiares.impressoesMin).toBe(80);
  });

  it("com credencial configurada, informa configurado: true", async () => {
    const admin = await asAdmin();
    const res = await withGoogleEnv(() => admin.get("/api/dashboard/performance/quase-la"));
    expect(res.body.configurado).toBe(true);
  });
});

describe("GET /api/dashboard/performance/funil-newsletter (PERF-04)", () => {
  const ga4 = (day, pagePath, ctaClicks, formStarts, leads) => ({ day, source: "ga4", pagePath, ctaClicks, formStarts, leads });
  const sub = (email, daysAgo, location = "post") => ({
    email,
    status: "active",
    source: { location },
    createdAt: new Date(startOfDay(daysFromToday(-daysAgo)).getTime() + 12 * 3600 * 1000),
  });

  it("sem sessão: 401; período inválido: 400", async () => {
    expect((await api().get("/api/dashboard/performance/funil-newsletter")).status).toBe(401);
    const admin = await asAdmin();
    expect((await admin.get("/api/dashboard/performance/funil-newsletter?days=7")).status).toBe(400);
  });

  it("sem credencial e sem dados: zeros, taxas nulas, sem erro", async () => {
    const admin = await asAdmin();
    const res = await admin.get("/api/dashboard/performance/funil-newsletter");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      configurado: false,
      days: 30,
      etapas: { ctaClicks: 0, formStarts: 0, leads: 0 },
      taxas: { cliqueParaFormulario: null, formularioParaLead: null, cliqueParaLead: null },
      assinantes: { novosPeloSite: 0, novosTotal: 0 },
      diferenca: 0,
    });
  });

  it("soma as etapas do GA4 no período, conta assinantes do banco e calcula taxas e diferença", async () => {
    const admin = await asAdmin();
    await PerformanceDaily.create([
      ga4(daysFromToday(-2), "/blog/a", 60, 20, 4),
      ga4(daysFromToday(-5), "/", 40, 10, 1),
      ga4(daysFromToday(-40), "/blog/a", 999, 999, 999), // fora dos 30 dias
      { day: daysFromToday(-2), source: "gsc", pagePath: "/blog/a", clicks: 5, impressions: 50 }, // não é GA4
    ]);
    await models.Subscriber.collection.insertMany([
      sub("a@x.dev", 1, "post"),
      sub("b@x.dev", 3, "home"),
      sub("c@x.dev", 10, "suggestion"),
      sub("d@x.dev", 12, "post"),
      sub("e@x.dev", 13, "post"),
      sub("f@x.dev", 14, "post"),
      sub("manual@x.dev", 2, "manual"), // cadastrado pelo admin: não passa pelo formulário
      sub("import@x.dev", 2, "import"),
      sub("antigo@x.dev", 45, "post"), // fora do período
    ]);

    const res = await admin.get("/api/dashboard/performance/funil-newsletter?days=30");
    expect(res.status).toBe(200);
    expect(res.body.periodo).toEqual({ inicio: daysFromToday(-29), fim: daysFromToday(0) });
    expect(res.body.etapas).toEqual({ ctaClicks: 100, formStarts: 30, leads: 5 });
    expect(res.body.taxas.cliqueParaFormulario).toBeCloseTo(0.3);
    expect(res.body.taxas.formularioParaLead).toBeCloseTo(5 / 30);
    expect(res.body.taxas.cliqueParaLead).toBeCloseTo(0.05);
    expect(res.body.assinantes).toEqual({ novosPeloSite: 6, novosTotal: 8 });
    // 6 assinaturas pelo site, 5 generate_lead: 1 que o GA4 não viu
    expect(res.body.diferenca).toBe(1);

    // 90 dias alcança o dia antigo e o assinante antigo
    const longo = await admin.get("/api/dashboard/performance/funil-newsletter?days=90");
    expect(longo.body.etapas.ctaClicks).toBe(1099);
    expect(longo.body.assinantes.novosPeloSite).toBe(7);
  });

  it("com credencial configurada, informa configurado: true", async () => {
    const admin = await asAdmin();
    const res = await withGoogleEnv(() => admin.get("/api/dashboard/performance/funil-newsletter"));
    expect(res.body.configurado).toBe(true);
  });
});
