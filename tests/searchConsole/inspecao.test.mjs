import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, asAdmin, createPost, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const svc = require("../../app/services/searchConsoleInspection.service");
const { inspectUrl, QuotaError } = require("../../app/services/google/urlInspection");
const { BlogPost } = models;

// Credencial falsa só dentro do teste que a cria
afterEach(() => {
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = "";
  process.env.GSC_INSPECTION_ATIVO = "";
  require("../../app/services/google/serviceAccount").clearTokenCache();
});
const DAY = 86400000;
const CRED = { GOOGLE_SERVICE_ACCOUNT_JSON: "{}", GSC_INSPECTION_ATIVO: "1" };

const pub = (o = {}) => createPost({ status: "published", published: true, publishedAt: new Date("2026-11-01T12:00:00Z"), ...o, title: `Post ${o.title || "teste"}` });
const PASS = { verdict: "PASS", coverageState: "Submitted and indexed", indexingState: "INDEXING_ALLOWED", lastCrawlTime: "2026-12-10T10:00:00Z" };
const DISC = { verdict: "NEUTRAL", coverageState: "Discovered - currently not indexed" };
const CRAWL = { verdict: "NEUTRAL", coverageState: "Crawled - currently not indexed", lastCrawlTime: "2026-12-10T10:00:00Z" };

describe("mapState", () => {
  it("indexado", () => expect(svc.mapState(PASS)).toMatchObject({ estado: "indexado", coverageState: "Submitted and indexed" }));
  it("detectado e rastreado (inglês e pt-BR)", () => {
    expect(svc.mapState(DISC).estado).toBe("detectado");
    expect(svc.mapState(CRAWL).estado).toBe("rastreado");
    expect(svc.mapState({ verdict: "NEUTRAL", coverageState: "Detectada: atualmente não indexada" }).estado).toBe("detectado");
    expect(svc.mapState({ verdict: "NEUTRAL", coverageState: "Rastreada: atualmente não indexada" }).estado).toBe("rastreado");
  });
  it("robots, noindex e 404 viram erro com mensagem", () => {
    expect(svc.mapState({ verdict: "FAIL", coverageState: "Blocked by robots.txt", robotsTxtState: "DISALLOWED" })).toMatchObject({ estado: "erro", mensagem: "Blocked by robots.txt" });
    expect(svc.mapState({ verdict: "NEUTRAL", coverageState: "Excluded by 'noindex' tag", indexingState: "BLOCKED_BY_META_TAG" }).estado).toBe("erro");
    expect(svc.mapState({ verdict: "FAIL", coverageState: "Not found (404)", pageFetchState: "NOT_FOUND" }).estado).toBe("erro");
  });
  it("inesperado vira outro com o texto bruto; vazio vira erro", () => {
    expect(svc.mapState({ verdict: "NEUTRAL", coverageState: "Alternate page with proper canonical tag" })).toMatchObject({ estado: "outro", mensagem: "Alternate page with proper canonical tag" });
    expect(svc.mapState(null).estado).toBe("erro");
  });
});

describe("applyOutcome (regras de conferido, 7 dias e reabertura)", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("indexado confere sozinho (auto) e limpa a primeira vez não indexado", () => {
    const set = svc.applyOutcome({ searchConsole: { primeiraVezNaoIndexadoEm: new Date("2026-12-01") } }, svc.mapState(PASS), now);
    expect(set.searchConsoleConferidoEm).toEqual(now);
    expect(set["searchConsole.conferidoOrigem"]).toBe("auto");
    expect(set["searchConsole.primeiraVezNaoIndexadoEm"]).toBeNull();
  });
  it("não sobrescreve conferência manual existente", () => {
    const set = svc.applyOutcome({ searchConsoleConferidoEm: new Date("2026-12-01"), searchConsole: { conferidoOrigem: "manual" } }, svc.mapState(PASS), now);
    expect(set).not.toHaveProperty("searchConsoleConferidoEm");
  });
  it("deixou de estar indexado: reabre o automático, mantém o manual, mantém a primeira data", () => {
    const first = new Date("2026-12-05");
    const auto = svc.applyOutcome({ searchConsoleConferidoEm: new Date(), searchConsole: { conferidoOrigem: "auto", estado: "indexado" } }, svc.mapState(DISC), now);
    expect(auto.searchConsoleConferidoEm).toBeNull();
    expect(auto["searchConsole.primeiraVezNaoIndexadoEm"]).toEqual(now);
    const manual = svc.applyOutcome({ searchConsoleConferidoEm: new Date(), searchConsole: { conferidoOrigem: "manual" } }, svc.mapState(DISC), now);
    expect(manual).not.toHaveProperty("searchConsoleConferidoEm");
    expect(svc.applyOutcome({ searchConsole: { primeiraVezNaoIndexadoEm: first } }, svc.mapState(CRAWL), now)["searchConsole.primeiraVezNaoIndexadoEm"]).toEqual(first);
  });
  it("erro não confere, não reabre e não mexe no último estado válido", () => {
    const set = svc.applyOutcome({ searchConsoleConferidoEm: new Date(), searchConsole: { estado: "indexado" } }, { estado: "erro", mensagem: "HTTP 403" }, now);
    expect(Object.keys(set).sort()).toEqual(["searchConsole.erro", "searchConsole.ultimaTentativaEm"]);
  });
  it("regra dos 7 dias", () => {
    const mk = (estado, d) => ({ _id: estado + d, searchConsole: { estado, primeiraVezNaoIndexadoEm: new Date(now - d * DAY) } });
    const list = svc.naoIndexadosHaMaisDe([mk("detectado", 8), mk("rastreado", 3), mk("indexado", 30), mk("outro", 10)], now, 7);
    expect(list.map((p) => p._id)).toEqual(["detectado8", "outro10"]);
  });
});

describe("pickBatch", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const sc = (estado, ago) => ({ estado, ultimaChecagemEm: new Date(now - ago * DAY), ultimaTentativaEm: new Date(now - ago * DAY) });
  const posts = [
    { _id: "idx-velho", publishedAt: new Date("2026-01-01"), searchConsole: sc("indexado", 40) },
    { _id: "idx-novo", publishedAt: new Date("2026-02-01"), searchConsole: sc("indexado", 2) },
    { _id: "nao-idx", publishedAt: new Date("2026-03-01"), searchConsole: sc("detectado", 2) },
    { _id: "nunca", publishedAt: new Date("2026-04-01") },
  ];
  it("prioridade: nunca checado, não indexado, indexado antigo; indexado recente fica de fora", () => {
    expect(svc.pickBatch(posts, { now, limit: 10 }).map((p) => p._id)).toEqual(["nunca", "nao-idx", "idx-velho"]);
  });
  it("respeita o teto", () => expect(svc.pickBatch(posts, { now, limit: 2 }).map((p) => p._id)).toEqual(["nunca", "nao-idx"]));
  it("cursor: quem já foi tentado na rodada fica de fora; checado há menos de 20 h também", () => {
    const cursor = { passStartedAt: new Date(now - 1000) };
    const tried = [{ _id: "a", searchConsole: { ultimaTentativaEm: new Date(now - 500) } }, { _id: "b" }];
    expect(svc.pickBatch(tried, { now, limit: 10, cursor }).map((p) => p._id)).toEqual(["b"]);
    const recent = [{ _id: "c", searchConsole: { estado: "detectado", ultimaChecagemEm: new Date(now - 3600e3), ultimaTentativaEm: new Date(now - 3600e3) } }];
    expect(svc.pickBatch(recent, { now, limit: 10 })).toEqual([]);
  });
});

describe("suggestLinks", () => {
  it("não aponta para o próprio post, rascunho, lixeira nem quem já linka", () => {
    const target = { _id: "t", title: "Alvo", slug: "alvo", cluster: "seo", category: "tecnologia", tags: ["a"] };
    const mk = (id, o = {}) => ({ _id: id, title: id, slug: id, status: "published", cluster: "seo", category: "tecnologia", tags: [], publishedAt: new Date(), ...o });
    const res = svc.suggestLinks(target, [target, mk("ok1"), mk("rascunho", { status: "draft" }), mk("lixo", { deletedAt: new Date() }), mk("ja", { content: '<a href="/blog/alvo">x</a>' }), mk("fora", { cluster: null, category: "outra" }), mk("ok2", { tags: ["a"] })]);
    expect(res.map((s) => s.origem.slug)).toEqual(["ok2", "ok1"]);
    expect(res[0].ancora).toBe("Alvo");
  });
});

describe("cliente da API (fetch mockado)", () => {
  const fakeCred = async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = require("../../app/services/google/serviceAccount");
    sa.clearTokenCache();
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "t@t.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  };
  const mockFetch = (apiRes) =>
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      if (String(url).includes("oauth2")) return { ok: true, status: 200, json: async () => ({ access_token: "tok", expires_in: 3600 }) };
      if (apiRes instanceof Error) throw apiRes;
      return { ok: apiRes.status < 400, status: apiRes.status, json: async () => apiRes.body };
    }));

  it("200: manda o corpo certo e devolve indexStatusResult", async () => {
    await fakeCred();
    mockFetch({ status: 200, body: { inspectionResult: { indexStatusResult: PASS } } });
    expect(await inspectUrl("https://blog.marck0101.com.br/blog/x")).toMatchObject({ verdict: "PASS" });
    const call = fetch.mock.calls.find(([u]) => String(u).includes("urlInspection"));
    expect(call[0]).toBe("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect");
    expect(JSON.parse(call[1].body)).toEqual({ inspectionUrl: "https://blog.marck0101.com.br/blog/x", siteUrl: "sc-domain:marck0101.com.br", languageCode: "pt-BR" });
  });
  it("403: erro com status; 429: QuotaError; timeout propaga", async () => {
    await fakeCred();
    mockFetch({ status: 403, body: { error: { message: "sem permissão" } } });
    await expect(inspectUrl("u")).rejects.toMatchObject({ status: 403, message: "sem permissão" });
    mockFetch({ status: 429, body: { error: { message: "quota" } } });
    await expect(inspectUrl("u")).rejects.toBeInstanceOf(QuotaError);
    mockFetch(Object.assign(new Error("timeout"), { name: "TimeoutError" }));
    await expect(inspectUrl("u")).rejects.toMatchObject({ name: "TimeoutError" });
  });
});

describe("runBatch", () => {
  const opts = (inspect, extra = {}) => ({ inspect, env: { ...process.env, ...CRED, GSC_INSPECTION_PAUSE_MS: "0" }, pause: async () => {}, ...extra });

  it("sem a flag GSC_INSPECTION_ATIVO=1 não chama a API, mesmo com credencial", async () => {
    await pub({ title: "F", slug: "f" });
    const inspect = vi.fn();
    const env = { ...process.env, GOOGLE_SERVICE_ACCOUNT_JSON: "{}", GSC_INSPECTION_ATIVO: "" };
    expect((await svc.runBatch({ inspect, env })).status).toBe("desligado");
    expect((await svc.runBatch({ inspect, env: { ...env, GSC_INSPECTION_ATIVO: "true" } })).status).toBe("desligado");
    expect(inspect).not.toHaveBeenCalled();
  });

  it("flag ligada sem credencial não chama a API", async () => {
    const inspect = vi.fn();
    expect((await svc.runBatch({ inspect, env: { ...process.env, GSC_INSPECTION_ATIVO: "1", GOOGLE_SERVICE_ACCOUNT_JSON: "", GOOGLE_SERVICE_ACCOUNT_FILE: "" } })).status).toBe("sem-credencial");
    expect(inspect).not.toHaveBeenCalled();
  });

  it("indexado fica conferido (auto); erro não confere nem apaga o estado anterior", async () => {
    const a = await pub({ title: "A", slug: "a" });
    const b = await pub({ title: "B", slug: "b", searchConsole: { estado: "detectado", ultimaChecagemEm: new Date(Date.now() - 3 * DAY), ultimaTentativaEm: new Date(Date.now() - 3 * DAY), primeiraVezNaoIndexadoEm: new Date(Date.now() - 3 * DAY) } });
    const inspect = vi.fn(async (url) => (url.endsWith("/a") ? PASS : Promise.reject(Object.assign(new Error("HTTP 403"), { status: 403 }))));
    const r = await svc.runBatch(opts(inspect));
    expect(r).toMatchObject({ checked: 2, indexed: 1 });
    const da = await BlogPost.findById(a._id).lean();
    expect(da.searchConsoleConferidoEm).toBeInstanceOf(Date);
    expect(da.searchConsole).toMatchObject({ estado: "indexado", conferidoOrigem: "auto" });
    const db = await BlogPost.findById(b._id).lean();
    expect(db.searchConsoleConferidoEm).toBeNull();
    expect(db.searchConsole).toMatchObject({ estado: "detectado", erro: { mensagem: "HTTP 403" } });
  });

  it("teto por execução e retomada pelo cursor", async () => {
    for (const s of ["p1", "p2", "p3"]) await pub({ title: s, slug: s });
    const inspect = vi.fn(async () => DISC);
    expect((await svc.runBatch(opts(inspect, { limit: 2 }))).checked).toBe(2);
    expect((await svc.runBatch(opts(inspect, { limit: 2 }))).checked).toBe(1); // os 2 já feitos ficam fora
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it("429 para limpo, grava a cota e preserva o restante", async () => {
    await pub({ title: "x1", slug: "x1" });
    await pub({ title: "x2", slug: "x2" });
    const inspect = vi.fn(async () => {
      throw new QuotaError("quota");
    });
    const r = await svc.runBatch(opts(inspect));
    expect(r).toMatchObject({ status: "cota", cotaEsgotada: true, checked: 0 });
    expect(inspect).toHaveBeenCalledTimes(1);
    expect((await svc.loadCursor()).cotaEsgotadaEm).toBeTruthy();
  });

  it("orçamento de tempo com relógio simulado: para antes de estourar", async () => {
    for (const s of ["t1", "t2", "t3", "t4"]) await pub({ title: s, slug: s });
    let t = Date.now();
    const inspect = vi.fn(async () => {
      t += 12_000;
      return DISC;
    });
    const r = await svc.runBatch(opts(inspect, { clock: () => t, budgetMs: 45_000 }));
    expect(r.status).toBe("parcial");
    expect(r.checked).toBe(3); // 3 x 12 s; a 4ª chamada não cabe (13 s de folga)
    expect(r.restantes).toBe(1);
  });
});

describe("rotas", () => {
  it("cron sem segredo: 401 e nada é inspecionado", async () => {
    expect((await api().get("/api/cron/daily")).status).toBe(401);
  });
  it("cron com segredo roda a inspeção só com flag e credencial (sem flag: desligado)", async () => {
    await pub({ title: "C", slug: "c" });
    const res = await api().get("/api/cron/daily").set("Authorization", "Bearer cron-de-teste");
    expect(res.status).toBe(200);
    expect(res.body.searchConsole).toBe("desligado");
  });
  it("cron respeita o teto GSC_INSPECTION_LIMIT", async () => {
    const old = { ...process.env };
    Object.assign(process.env, CRED, { GSC_INSPECTION_LIMIT: "1", GSC_INSPECTION_PAUSE_MS: "0" });
    const sa = require("../../app/services/google/serviceAccount");
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    sa.clearTokenCache();
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "t@t.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
    vi.stubGlobal("fetch", vi.fn(async (url) =>
      String(url).includes("oauth2")
        ? { ok: true, status: 200, json: async () => ({ access_token: "t", expires_in: 3600 }) }
        : { ok: true, status: 200, json: async () => ({ inspectionResult: { indexStatusResult: PASS } }) }));
    await pub({ title: "L1", slug: "l1" });
    await pub({ title: "L2", slug: "l2" });
    try {
      const res = await api().get("/api/cron/daily").set("Authorization", "Bearer cron-de-teste");
      expect(res.body.searchConsoleChecked).toBe(1);
      expect(fetch.mock.calls.filter(([u]) => String(u).includes("urlInspection"))).toHaveLength(1);
    } finally {
      for (const k of ["GOOGLE_SERVICE_ACCOUNT_JSON", "GSC_INSPECTION_ATIVO", "GSC_INSPECTION_LIMIT", "GSC_INSPECTION_PAUSE_MS"]) process.env[k] = old[k] ?? "";
      sa.clearTokenCache();
    }
  });
  it("status e conferir-agora exigem admin; manual marca origem manual", async () => {
    expect((await api().get("/api/posts/search-console/status")).status).toBe(401);
    expect((await api().post("/api/posts/search-console/conferir-agora")).status).toBe(401);
    const admin = await asAdmin();
    const p = await pub({ title: "M", slug: "m" });
    await admin.patch(`/api/posts/${p._id}/search-console`).send({});
    expect((await BlogPost.findById(p._id).lean()).searchConsole.conferidoOrigem).toBe("manual");
    const st = await admin.get("/api/posts/search-console/status");
    expect(st.status).toBe(200);
    expect(st.body.posts).toHaveLength(1);
    expect(st.body.posts[0]).not.toHaveProperty("content");
    expect(st.body.execucao.configurado).toBe(false);
    const off = await admin.post("/api/posts/search-console/conferir-agora");
    expect(off.status).toBe(200);
    expect(off.body.status).toBe("desligado");
  });
  it("status lista não indexados há mais de 7 dias com sugestões", async () => {
    const admin = await asAdmin();
    await pub({ title: "Alvo", slug: "alvo", cluster: null, searchConsole: { estado: "detectado", ultimaChecagemEm: new Date(), primeiraVezNaoIndexadoEm: new Date(Date.now() - 9 * DAY) } });
    await pub({ title: "Vizinho", slug: "vizinho" });
    const st = await admin.get("/api/posts/search-console/status");
    expect(st.body.naoIndexados7Dias).toHaveLength(1);
    expect(st.body.naoIndexados7Dias[0].sugestoes[0]).toMatchObject({ origem: { slug: "vizinho" }, ancora: "Post Alvo" });
  });
});
