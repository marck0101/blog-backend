import { createRequire } from "node:module";
import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { api, asAdmin, createPost } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { fetchPageSpeed, parsePageSpeed } = require("../../app/services/google/pagespeed");
const { fetchGa4Vitals } = require("../../app/services/google/analytics");
const { collectPerformance } = require("../../app/services/google/collect");
const { clearTokenCache } = require("../../app/services/google/serviceAccount");
const {
  runPageSpeed,
  trackedPages,
  resetWarning,
  BUDGET_MS,
  PSI_TIMEOUT_MS,
  MAX_PER_RUN,
} = require("../../app/services/technicalHealth.service");
const { runDailyJobs } = require("../../app/services/scheduler.service");
const PageSpeedRun = require("../../app/models/pageSpeedRun.model");
const PerformanceDaily = require("../../app/models/performanceDaily.model");
const WebVitalsField = require("../../app/models/webVitalsField.model");
const { SITE_URL } = require("../../app/config/urls");
const { addDays, dayKey } = require("../../app/utils/dates");

const published = { status: "published", published: true, publishedAt: new Date() };
const DAY = 24 * 60 * 60 * 1000;
const lab = { nota: 87, lcpMs: 2100, cls: 0.02, tbtMs: 150, fcpMs: 1200, inpMs: null };

/** Relógio falso: cada medição "leva" `ms` */
function fakeClock(ms, result = lab) {
  let t = 0;
  const clock = () => t;
  const measure = vi.fn(async () => {
    t += ms;
    return result;
  });
  return { clock, measure, deadline: BUDGET_MS };
}

// Resposta real resumida do PageSpeed Insights v5
const psiBody = {
  lighthouseResult: {
    fetchTime: "2026-12-01T12:00:05.000Z",
    categories: { performance: { score: 0.734 } },
    audits: {
      "largest-contentful-paint": { numericValue: 3456.7 },
      "cumulative-layout-shift": { numericValue: 0.04321 },
      "total-blocking-time": { numericValue: 289.4 },
      "first-contentful-paint": { numericValue: 1800.2 },
    },
  },
};

describe("PageSpeed: leitura da resposta", () => {
  it("parsePageSpeed tira nota 0–100, LCP, CLS, TBT e FCP; INP fica null (não há em laboratório)", () => {
    expect(parsePageSpeed(psiBody)).toEqual({
      nota: 73,
      lcpMs: 3457,
      cls: 0.043,
      tbtMs: 289,
      fcpMs: 1800,
      inpMs: null,
      lighthouseEm: new Date("2026-12-01T12:00:05.000Z"),
    });
    expect(() => parsePageSpeed({})).toThrow(/lighthouseResult/);
  });

  it("fetchPageSpeed pede celular + performance com a chave; erro do Google não vaza a chave (fetch simulado)", async () => {
    const urls = [];
    vi.stubGlobal("fetch", async (url) => {
      urls.push(new URL(url));
      return { ok: true, json: async () => psiBody };
    });
    const r = await fetchPageSpeed({ url: `${SITE_URL}/blog/a`, key: "CHAVE-SECRETA", timeoutMs: 1000 });
    expect(r.nota).toBe(73);
    expect(urls[0].searchParams.get("url")).toBe(`${SITE_URL}/blog/a`);
    expect(urls[0].searchParams.get("strategy")).toBe("mobile");
    expect(urls[0].searchParams.get("category")).toBe("performance");
    expect(urls[0].searchParams.get("key")).toBe("CHAVE-SECRETA");

    vi.stubGlobal("fetch", async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "API key CHAVE-SECRETA not valid" } }) }));
    await expect(fetchPageSpeed({ url: SITE_URL, key: "CHAVE-SECRETA", timeoutMs: 1000 })).rejects.toThrow("PageSpeed: API key *** not valid");
  });
});

describe("PageSpeed: rodízio semanal (PERF-05)", () => {
  it("sem PAGESPEED_API_KEY: desligado, avisa uma vez, não chama nada e a rotina diária segue", async () => {
    resetWarning();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(await runPageSpeed()).toEqual({ status: "desligado", medidas: 0, pendentes: 0, errors: [] });
    await runPageSpeed();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("PAGESPEED_API_KEY"))).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    const summary = await runDailyJobs();
    expect(summary.pagespeed).toBe("desligado");
    expect(summary.errors).toEqual([]);
    expect(await PageSpeedRun.countDocuments()).toBe(0);
  });

  it("acompanha a home e os 5 posts mais vistos no GA4 (28 dias), completando com o contador interno", async () => {
    const posts = await Promise.all(
      ["a", "b", "c", "d", "e", "f", "g"].map((slug, i) => createPost({ ...published, slug, title: `Post ${slug}`, views: i }))
    );
    const today = dayKey();
    const ga4 = (post, views, day = today) => ({ day, source: "ga4", pagePath: `/blog/${post.slug}`, post: post._id, views });
    await PerformanceDaily.create([ga4(posts[0], 50), ga4(posts[1], 30), ga4(posts[2], 10), ga4(posts[3], 999, addDays(today, -40))]);
    const pages = await trackedPages();
    expect(pages.map((p) => p.pagePath)).toEqual(["/", "/blog/a", "/blog/b", "/blog/c", "/blog/g", "/blog/f"]);
    expect(pages[0]).toMatchObject({ url: `${SITE_URL}/`, tipo: "home", post: null });
    expect(pages[1]).toMatchObject({ url: `${SITE_URL}/blog/a`, tipo: "post", post: { slug: "a" } });
  });

  it("cada URL tem no máximo uma medição por semana", async () => {
    await createPost({ ...published, slug: "unico" });
    const day0 = new Date("2026-12-01T12:00:00Z");
    const measured = [];
    for (let d = 0; d < 15; d++) {
      const { clock, measure, deadline } = fakeClock(1000);
      await runPageSpeed({ now: new Date(day0.getTime() + d * DAY), clock, deadline, measure });
      measured.push(...measure.mock.calls.map((c) => `${d}:${new URL(c[0]).pathname}`));
    }
    // 2 URLs (home + 1 post), 2 por rodada: medidas nos dias 0, 7 e 14, nunca antes de 7 dias
    expect(measured).toEqual(["0:/", "0:/blog/unico", "7:/", "7:/blog/unico", "14:/", "14:/blog/unico"]);
    const runs = await PageSpeedRun.find({ url: `${SITE_URL}/` }).sort({ measuredAt: 1 }).lean();
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i].measuredAt - runs[i - 1].measuredAt).toBeGreaterThanOrEqual(7 * DAY);
    }
  });

  it("rodízio cabe no tempo: com ~20 s por chamada mede 1 URL por dia e passa por todas em 6 dias", async () => {
    await Promise.all(["a", "b", "c", "d", "e"].map((slug) => createPost({ ...published, slug })));
    const day0 = new Date("2026-12-01T12:00:00Z");
    const seen = [];
    for (let d = 0; d < 7; d++) {
      const { clock, measure, deadline } = fakeClock(20_000);
      const res = await runPageSpeed({ now: new Date(day0.getTime() + d * DAY), clock, deadline, measure });
      // Só começa a chamada se o tempo-limite inteiro dela cabe antes do prazo
      expect(clock()).toBeLessThanOrEqual(deadline);
      for (const c of measure.mock.calls) expect(c[1]).toBe(PSI_TIMEOUT_MS);
      expect(measure.mock.calls.length).toBeLessThanOrEqual(1);
      seen.push(...measure.mock.calls.map((c) => new URL(c[0]).pathname));
      if (d === 6) expect(res.status).toBe("nada a medir");
    }
    expect(seen).toEqual(["/", "/blog/a", "/blog/b", "/blog/c", "/blog/d", "/blog/e"]);
    expect(BUDGET_MS).toBeLessThan(60_000);
  });

  it("chamada rápida: no máximo 2 por rodada; prazo já curto: nenhuma", async () => {
    await Promise.all(["a", "b", "c"].map((slug) => createPost({ ...published, slug })));
    const fast = fakeClock(3000);
    expect((await runPageSpeed(fast)).medidas).toBe(MAX_PER_RUN);

    const { clock, measure } = fakeClock(3000);
    const res = await runPageSpeed({ clock, measure, deadline: PSI_TIMEOUT_MS - 1 });
    expect(measure).not.toHaveBeenCalled();
    expect(res).toMatchObject({ status: "ok", medidas: 0, pendentes: 2 });
  });

  it("falha do Google: grava a tentativa, não conta para a semana e a URL vai para o fim do rodízio", async () => {
    await createPost({ ...published, slug: "a" });
    const day0 = new Date("2026-12-01T12:00:00Z");
    const failing = vi.fn(async (url) => {
      if (url.endsWith("/")) throw new Error("PageSpeed: HTTP 500");
      return lab;
    });
    const r1 = await runPageSpeed({ now: day0, clock: () => 0, deadline: BUDGET_MS, measure: failing });
    expect(r1).toMatchObject({ status: "parcial", medidas: 1, errors: ["/: PageSpeed: HTTP 500"] });
    // Dia seguinte: a home ainda pode ser medida (falha não conta), o post não
    const next = vi.fn(async () => lab);
    await runPageSpeed({ now: new Date(day0.getTime() + DAY), clock: () => 0, deadline: BUDGET_MS, measure: next });
    expect(next.mock.calls.map((c) => c[0])).toEqual([`${SITE_URL}/`]);
  });
});

describe("Web Vitals de campo do GA4 (PERF-05)", () => {
  it("fetchGa4Vitals pede LCP/INP/CLS por página e devolve a média (CLS na escala normal)", async () => {
    clearTokenCache();
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const env = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: "sa@teste.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    });
    const payloads = [];
    const row = (page, name, count, value) => ({ dimensionValues: [{ value: page }, { value: name }], metricValues: [{ value: count }, { value }] });
    vi.stubGlobal("fetch", async (url, init) => {
      const json = (b) => ({ ok: true, json: async () => b });
      if (String(url).includes("oauth2")) return json({ access_token: "tk", expires_in: 3600 });
      payloads.push(JSON.parse(init.body));
      return json({
        rows: [
          row("/blog/a", "LCP", "4", "10000"),
          row("/blog/a/", "LCP", "1", "5000"),
          row("/blog/a", "CLS", "2", "150"),
          row("/", "INP", "3", "600"),
          row("/", "page_view", "9", "0"),
        ],
      });
    });
    try {
      const rows = await fetchGa4Vitals({ propertyId: "123", startDate: "2026-11-03", endDate: "2026-11-30" });
      expect(payloads[0].dimensionFilter.filter.inListFilter.values).toEqual(["LCP", "INP", "CLS"]);
      expect(payloads[0].metrics).toEqual([{ name: "eventCount" }, { name: "eventValue" }]);
      expect(rows).toEqual([
        { pagePath: "/blog/a", lcp: { media: 3000, amostras: 5 }, inp: null, cls: { media: 0.075, amostras: 2 } },
        { pagePath: "/", lcp: null, inp: { media: 200, amostras: 3 }, cls: null },
      ]);
    } finally {
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON = env;
      clearTokenCache();
    }
  });

  it("a coleta diária grava o retrato e substitui na coleta seguinte", async () => {
    const vitals = (rows) => ({ ga4: null, gsc: null, gscQueries: null, ga4Vitals: vi.fn(async () => rows) });
    const res = await collectPerformance({ client: vitals([{ pagePath: "/", lcp: { media: 2500, amostras: 10 }, inp: null, cls: null }]) });
    expect(res).toMatchObject({ status: "ok", ga4Vitals: 1 });
    await collectPerformance({ client: vitals([{ pagePath: "/blog/a", lcp: null, inp: { media: 120, amostras: 4 }, cls: null }]) });
    const docs = await WebVitalsField.find().lean();
    expect(docs.map((d) => d.pagePath)).toEqual(["/blog/a"]);
  });
});

describe("GET /api/dashboard/performance/saude-tecnica (PERF-05)", () => {
  it("sem sessão: 401", async () => {
    expect((await api().get("/api/dashboard/performance/saude-tecnica")).status).toBe(401);
  });

  it("sem chave e sem GA4: lista home + posts sem medição, campo null com o motivo", async () => {
    await createPost({ ...published, slug: "a", title: "Post A" });
    const admin = await asAdmin();
    const res = await admin.get("/api/dashboard/performance/saude-tecnica");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ configurado: false, campoConfigurado: false, estrategia: "mobile", intervaloDias: 7 });
    expect(res.body.paginas).toHaveLength(2);
    expect(res.body.paginas[1]).toMatchObject({
      url: `${SITE_URL}/blog/a`,
      pagePath: "/blog/a",
      tipo: "post",
      post: { slug: "a", title: "Post A" },
      laboratorio: null,
      ultimaTentativa: null,
      proximaMedicao: null,
      campo: null,
    });
    expect(res.body.paginas[1].campoMotivo).toMatch(/GA4 não configurado/);
  });

  it("com medição e campo: devolve a última nota boa com a data, a próxima data e a média do GA4", async () => {
    await createPost({ ...published, slug: "a" });
    const day0 = new Date("2026-12-01T12:00:00Z");
    await runPageSpeed({ now: day0, clock: () => 0, deadline: BUDGET_MS, measure: async () => lab });
    // tentativa que falhou depois: aparece em ultimaTentativa, mas o laboratório continua o da boa
    await PageSpeedRun.create({ url: `${SITE_URL}/`, pagePath: "/", measuredAt: new Date(day0.getTime() + 8 * DAY), day: "2026-12-09", ok: false, error: "HTTP 500" });
    await WebVitalsField.create({ pagePath: "/", lcp: { media: 2400, amostras: 30 }, inp: null, cls: { media: 0.05, amostras: 28 }, startDate: "2026-11-03", endDate: "2026-11-30" });

    const admin = await asAdmin();
    const home = (await admin.get("/api/dashboard/performance/saude-tecnica")).body.paginas[0];
    expect(home).toMatchObject({
      pagePath: "/",
      laboratorio: { ...lab, medidoEm: day0.toISOString() },
      ultimaTentativa: { ok: false, erro: "HTTP 500" },
      proximaMedicao: "2026-12-08",
      campo: { fonte: "ga4", tipo: "media", periodo: { inicio: "2026-11-03", fim: "2026-11-30" }, lcpMs: { media: 2400, amostras: 30 }, inpMs: null, cls: { media: 0.05, amostras: 28 } },
      campoMotivo: null,
    });
  });
});
