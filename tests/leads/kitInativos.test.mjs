import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { api, asAdmin, models, transporter, PANEL_ORIGIN } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const Lead = require("../../app/models/lead.model");
const allowedOrigins = require("../../app/config/origins");

const { Subscriber } = models;

const CATALOG = "https://servicos.marck0101.com.br";
const URL = "/api/leads/kit-inativos";

const valid = (overrides = {}) => ({
  email: "pessoa@exemplo.dev",
  name: "Pessoa Teste",
  source: {
    path: "/produtos/planilha-inativos",
    landingPath: "/produtos/planilha-inativos",
    referrer: "google.com",
    utmSource: "google",
    utmMedium: "organic",
    utmCampaign: "kit-inativos",
  },
  ...overrides,
});

const send = (body) => api().post(URL).set("Origin", CATALOG).send(body);

// Seção 28 do SISTEMA.md (R-LEAD-01 a R-LEAD-06)
describe("kit clientes inativos: pedido público", () => {
  it("grava o lead com a origem planilha-inativos e a UTM, e não inscreve sem a caixa", async () => {
    const res = await send(valid());
    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);

    const lead = await Lead.findOne({ email: "pessoa@exemplo.dev" }).lean();
    expect(lead).toMatchObject({
      kind: "material",
      leadSource: "planilha-inativos",
      name: "Pessoa Teste",
      newsletter: false,
      subscriber: null,
      requests: 1,
      source: { path: "/produtos/planilha-inativos", utmSource: "google", utmMedium: "organic", utmCampaign: "kit-inativos", referrer: "google.com" },
    });
    expect(lead.createdAt).toBeInstanceOf(Date);
    expect(await Subscriber.countDocuments()).toBe(0);
  });

  it("email repetido não duplica: soma o pedido, atualiza a data e responde igual", async () => {
    const first = await send(valid());
    const before = await Lead.findOne({}).lean();
    await new Promise((r) => setTimeout(r, 5));
    const second = await send(valid({ email: "PESSOA@exemplo.dev", name: undefined }));
    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);

    expect(await Lead.countDocuments()).toBe(1);
    const after = await Lead.findOne({}).lean();
    expect(after.requests).toBe(2);
    expect(after.name).toBe("Pessoa Teste");
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    expect(after.lastRequestAt.getTime()).toBeGreaterThan(before.lastRequestAt.getTime());
  });

  it("recusa email inválido ou ausente e newsletter que não é booleano", async () => {
    expect((await send(valid({ email: "nao-e-email" }))).status).toBe(422);
    expect((await send(valid({ email: undefined }))).status).toBe(422);
    expect((await send(valid({ newsletter: "sim" }))).status).toBe(422);
    expect(await Lead.countDocuments()).toBe(0);
  });

  it("robô que preenche o campo escondido recebe sucesso e nada é guardado", async () => {
    const res = await send(valid({ newsletter: true, website: "http://spam.example" }));
    expect(res.status).toBe(201);
    expect(await Lead.countDocuments()).toBe(0);
    expect(await Subscriber.countDocuments()).toBe(0);
  });

  it("newsletter true inscreve com location planilha-inativos e liga o lead ao cadastro", async () => {
    const res = await send(valid({ newsletter: true }));
    expect(res.status).toBe(201);

    const sub = await Subscriber.findOne({ email: "pessoa@exemplo.dev" }).lean();
    expect(sub.status).toBe("active");
    expect(sub.categories.length).toBeGreaterThan(1);
    expect(sub.source).toMatchObject({ location: "planilha-inativos", utmSource: "google", path: "/produtos/planilha-inativos" });

    const lead = await Lead.findOne({}).lean();
    expect(lead.newsletter).toBe(true);
    expect(String(lead.subscriber)).toBe(String(sub._id));
  });

  it("quem já assina não é alterado nem recebe erro", async () => {
    const sub = await Subscriber.create({ email: "pessoa@exemplo.dev", categories: ["design"], source: { location: "home" } });
    const res = await send(valid({ newsletter: true }));
    expect(res.status).toBe(201);
    const same = await Subscriber.findById(sub._id).lean();
    expect(same.categories).toEqual(["design"]);
    expect(same.source.location).toBe("home");
    expect(await Subscriber.countDocuments()).toBe(1);
  });

  it("newsletter false (ou ausente) não inscreve", async () => {
    await send(valid({ newsletter: false }));
    await send(valid({ email: "outra@exemplo.dev" }));
    expect(await Subscriber.countDocuments()).toBe(0);
    expect(await Lead.countDocuments()).toBe(2);
  });

  it("avisa o Marcos por email só no primeiro pedido (mock, nada sai)", async () => {
    process.env.GMAIL_USER = "blog@exemplo.dev";
    try {
      await send(valid());
      await send(valid());
      const calls = transporter.sendMail.mock.calls.filter(([m]) => m.subject.includes("Kit clientes inativos"));
      expect(calls).toHaveLength(1);
    } finally {
      process.env.GMAIL_USER = "";
    }
  });

  it("limita a 5 pedidos por IP a cada 30 min", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await send(valid({ email: `p${i}@exemplo.dev` }))).status).toBe(201);
    }
    const blocked = await send(valid({ email: "p9@exemplo.dev" }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeTruthy();
  });
});

describe("kit clientes inativos: CORS só nesta rota", () => {
  it("preflight do catálogo é liberado sem credenciais", async () => {
    const res = await api()
      .options(URL)
      .set("Origin", CATALOG)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(CATALOG);
    expect(res.headers["access-control-allow-methods"]).toContain("POST");
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("POST do catálogo recebe a origem liberada e nenhum Allow-Credentials", async () => {
    const res = await send(valid());
    expect(res.headers["access-control-allow-origin"]).toBe(CATALOG);
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("outra origem é recusada nesta rota", async () => {
    const res = await api().post(URL).set("Origin", "https://site-qualquer.example").send(valid());
    expect(res.status).toBe(403);
    expect(await Lead.countDocuments()).toBe(0);
  });

  it("outras rotas continuam recusando o catálogo", async () => {
    const sub = await api().post("/api/subscribers").set("Origin", CATALOG).send({ email: "x@exemplo.dev" });
    expect(sub.status).toBe(403);
    const pre = await api()
      .options("/api/subscribers")
      .set("Origin", CATALOG)
      .set("Access-Control-Request-Method", "POST");
    expect(pre.headers["access-control-allow-origin"]).toBeUndefined();
    const health = await api().get("/api/health").set("Origin", CATALOG);
    expect(health.status).toBe(403);
  });

  it("origins.js (CORS global e CSRF do painel) não ganhou o catálogo", () => {
    expect(allowedOrigins).not.toContain(CATALOG);
    expect(allowedOrigins).toEqual([
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://192.168.0.112:5173",
      "http://192.168.0.145:5173",
      "https://blog.marck0101.com.br",
      "https://www.blog.marck0101.com.br",
    ]);
  });
});

describe("kit clientes inativos: painel", () => {
  it("lista com contagem por origem e exige login", async () => {
    await send(valid({ newsletter: true }));
    await send(valid({ email: "outra@exemplo.dev" }));

    expect((await api().get("/api/admin/leads").set("Origin", PANEL_ORIGIN)).status).toBe(401);

    const admin = await asAdmin();
    const res = await admin.get("/api/admin/leads");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.counts["planilha-inativos"]).toEqual({ total: 2, newsletter: 1 });
  });

  it("excluir é definitivo e mantém a inscrição", async () => {
    await send(valid({ newsletter: true }));
    const lead = await Lead.findOne({}).lean();
    const admin = await asAdmin();
    expect((await admin.delete(`/api/admin/leads/${lead._id}`)).status).toBe(200);
    expect(await Lead.countDocuments()).toBe(0);
    expect(await Subscriber.countDocuments()).toBe(1);
    expect((await admin.delete(`/api/admin/leads/${lead._id}`)).status).toBe(404);
  });
});
