import { createRequire } from "node:module";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { api, asAdmin, transporter, PANEL_ORIGIN } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const Lead = require("../../app/models/lead.model");
const { brPhone } = require("../../app/validation/leads.schemas");
const { main: migrateIndex } = require("../../scripts/migrate-lead-index");

const BLOG = "https://blog.marck0101.com.br";
const CATALOG = "https://servicos.marck0101.com.br";
const URL = "/api/leads/pre-diagnostico";

// Dados de teste fictícios (nada de dado real)
const valid = (overrides = {}) => ({
  negocio: "padaria-teste.example",
  cidade: "Cidade Teste",
  contato: "pessoa@exemplo.dev",
  mensagem: "Quero saber por que o site não traz pedido.",
  source: {
    landingPath: "/blog/post-teste",
    referrer: "google.com",
    utmSource: "lp",
    utmMedium: "referral",
    utmCampaign: "pre-diagnostico",
    ref: "lp",
    from: "/blog/post-teste",
    location: "ignorado",
  },
  ...overrides,
});

const send = (body, origin = BLOG) => api().post(URL).set("Origin", origin).send(body);
const pedidoMails = () => transporter.sendMail.mock.calls.filter(([m]) => m.subject.includes("pré-diagnóstico"));

// Seção 28 do SISTEMA.md (R-LEAD-08 a R-LEAD-12)
describe("pré-diagnóstico: pedido público", () => {
  it("grava o pedido com origem, UTM, ref e post de onde veio", async () => {
    const res = await send(valid());
    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);

    const lead = await Lead.findOne({ leadSource: "pre-diagnostico" }).lean();
    expect(lead).toMatchObject({
      kind: "pedido",
      leadSource: "pre-diagnostico",
      email: "pessoa@exemplo.dev",
      business: "padaria-teste.example",
      city: "Cidade Teste",
      message: "Quero saber por que o site não traz pedido.",
      requests: 1,
      newsletter: false,
      source: {
        path: "/pre-diagnostico",
        landingPath: "/blog/post-teste",
        referrer: "google.com",
        utmSource: "lp",
        utmMedium: "referral",
        utmCampaign: "pre-diagnostico",
        ref: "lp",
        from: "/blog/post-teste",
      },
    });
    expect(lead.phone).toBeUndefined();
  });

  it("aceita WhatsApp com DDD e guarda só os dígitos com 55", async () => {
    const res = await send(valid({ contato: "(55) 99999-0000", mensagem: undefined }));
    expect(res.status).toBe(201);
    const lead = await Lead.findOne({}).lean();
    expect(lead.phone).toBe("5555999990000");
    expect(lead.email).toBeUndefined();
    expect(lead.message).toBe("");
  });

  it("dois pedidos por WhatsApp de pessoas diferentes não colidem no índice do kit", async () => {
    expect((await send(valid({ contato: "55 99999-0001" }))).status).toBe(201);
    expect((await send(valid({ contato: "55 99999-0002" }))).status).toBe(201);
    expect(await Lead.countDocuments({ leadSource: "pre-diagnostico" })).toBe(2);
  });

  it("recusa campo faltando ou inválido com 422 e não grava", async () => {
    for (const body of [
      valid({ negocio: undefined }),
      valid({ negocio: " " }),
      valid({ cidade: undefined }),
      valid({ contato: undefined }),
      valid({ contato: "nao-e-contato" }),
      valid({ contato: "pessoa@" }),
      valid({ contato: "1234" }),
      valid({ contato: "(00) 99999-0000" }),
      valid({ mensagem: "x".repeat(1001) }),
    ]) {
      const res = await send(body);
      expect(res.status).toBe(422);
      expect(res.body.error).toBeTruthy();
    }
    expect(await Lead.countDocuments()).toBe(0);
    expect(pedidoMails()).toHaveLength(0);
  });

  it("robô que preenche o campo escondido recebe sucesso e nada é guardado nem avisado", async () => {
    process.env.GMAIL_USER = "blog@exemplo.dev";
    try {
      const res = await send(valid({ website: "http://spam.example" }));
      expect(res.status).toBe(201);
      expect(await Lead.countDocuments()).toBe(0);
      expect(pedidoMails()).toHaveLength(0);
    } finally {
      process.env.GMAIL_USER = "";
    }
  });

  it("mesmo contato em 24 h atualiza o pedido, soma requests e responde igual", async () => {
    const first = await send(valid());
    const second = await send(valid({ contato: "PESSOA@exemplo.dev", cidade: "Outra Cidade", mensagem: undefined }));
    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);

    expect(await Lead.countDocuments()).toBe(1);
    const lead = await Lead.findOne({}).lean();
    expect(lead.requests).toBe(2);
    expect(lead.city).toBe("Outra Cidade");
    // mensagem vazia no segundo não apaga a do primeiro
    expect(lead.message).toBe("Quero saber por que o site não traz pedido.");
  });

  it("mesmo contato depois de 24 h vira outro pedido", async () => {
    await send(valid());
    await Lead.updateOne({}, { lastRequestAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });
    await send(valid());
    expect(await Lead.countDocuments({ leadSource: "pre-diagnostico" })).toBe(2);
  });

  it("avisa o Marcos a cada pedido, inclusive o repetido (mock, nada sai)", async () => {
    process.env.GMAIL_USER = "blog@exemplo.dev";
    try {
      await send(valid());
      await send(valid());
      const calls = pedidoMails();
      expect(calls).toHaveLength(2);
      expect(calls[0][0].subject).toContain("padaria-teste.example");
      expect(calls[0][0].html).toContain("pessoa@exemplo.dev");
      expect(calls[0][0].html).toContain("ref=lp");
      expect(calls[1][0].subject).toContain("repetido");
    } finally {
      process.env.GMAIL_USER = "";
    }
  });

  it("escapa o HTML do que a pessoa escreveu no aviso", async () => {
    process.env.GMAIL_USER = "blog@exemplo.dev";
    try {
      await send(valid({ negocio: "<b>loja</b>\nlinha", mensagem: "<script>x</script>" }));
      const [[mail]] = pedidoMails();
      expect(mail.html).not.toContain("<script>");
      expect(mail.html).toContain("&lt;script&gt;");
      expect(mail.subject).not.toContain("\n");
    } finally {
      process.env.GMAIL_USER = "";
    }
  });

  it("falha no email não perde o pedido", async () => {
    process.env.GMAIL_USER = "blog@exemplo.dev";
    transporter.sendMail.mockRejectedValueOnce(new Error("smtp fora"));
    try {
      expect((await send(valid())).status).toBe(201);
      expect(await Lead.countDocuments()).toBe(1);
    } finally {
      process.env.GMAIL_USER = "";
    }
  });

  it("limita a 5 pedidos por IP a cada 30 min, sem dividir o contador com o kit", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await send(valid({ contato: `p${i}@exemplo.dev` }))).status).toBe(201);
    }
    const blocked = await send(valid({ contato: "p9@exemplo.dev" }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeTruthy();
    const kit = await api().post("/api/leads/kit-inativos").set("Origin", CATALOG).send({ email: "k@exemplo.dev" });
    expect(kit.status).toBe(201);
  });
});

describe("pré-diagnóstico: CORS e sessão", () => {
  it("preflight do blog é liberado pelo CORS global", async () => {
    const res = await api()
      .options(URL)
      .set("Origin", BLOG)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type,cache-control,pragma");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(BLOG);
  });

  it("o catálogo e outras origens são recusados nesta rota", async () => {
    expect((await send(valid(), CATALOG)).status).toBe(403);
    expect((await send(valid(), "https://site-qualquer.example")).status).toBe(403);
    expect(await Lead.countDocuments()).toBe(0);
  });

  it("não depende de cookie: sem sessão grava, e cookie inválido é ignorado", async () => {
    expect((await send(valid())).status).toBe(201);
    const withCookie = await api().post(URL).set("Origin", BLOG).set("Cookie", "admin_session=lixo").send(valid({ contato: "b@exemplo.dev" }));
    expect(withCookie.status).toBe(201);
    expect(await Lead.countDocuments()).toBe(2);
  });

  it("o kit continua com o CORS só do catálogo", async () => {
    const res = await api().post("/api/leads/kit-inativos").set("Origin", BLOG).send({ email: "k@exemplo.dev" });
    expect(res.status).toBe(403);
  });
});

describe("pré-diagnóstico: painel", () => {
  it("lista, filtra por leadSource e conta, com login", async () => {
    await send(valid());
    await send(valid({ contato: "55 99999-0003" }));
    await api().post("/api/leads/kit-inativos").set("Origin", CATALOG).send({ email: "k@exemplo.dev" });

    expect((await api().get("/api/admin/leads?leadSource=pre-diagnostico").set("Origin", PANEL_ORIGIN)).status).toBe(401);

    const admin = await asAdmin();
    const all = await admin.get("/api/admin/leads");
    expect(all.body.total).toBe(3);
    expect(all.body.counts["pre-diagnostico"]).toEqual({ total: 2, newsletter: 0 });
    expect(all.body.counts["planilha-inativos"]).toEqual({ total: 1, newsletter: 0 });

    const only = await admin.get("/api/admin/leads?leadSource=pre-diagnostico");
    expect(only.body.total).toBe(2);
    expect(only.body.leads.every((l) => l.leadSource === "pre-diagnostico")).toBe(true);
    expect(only.body.leads.map((l) => l.city)).toEqual(["Cidade Teste", "Cidade Teste"]);

    const removed = await admin.delete(`/api/admin/leads/${only.body.leads[0]._id}`);
    expect(removed.status).toBe(200);
    expect(await Lead.countDocuments({ leadSource: "pre-diagnostico" })).toBe(1);
  });
});

describe("telefone do Brasil", () => {
  it("normaliza formatos comuns e recusa o que não é telefone", () => {
    expect(brPhone("(55) 99999-1234")).toBe("5555999991234");
    expect(brPhone("+55 55 99999 1234")).toBe("5555999991234");
    expect(brPhone("055 3333-1234")).toBe("555533331234");
    expect(brPhone("11 3333-1234")).toBe("551133331234");
    expect(brPhone("55 8999-1234")).toBe(null); // fixo não começa com 8
    expect(brPhone("55 89999-1234")).toBe(null); // celular começa com 9
    expect(brPhone("99999-1234")).toBe(null); // sem DDD
    expect(brPhone("abc 99999-1234")).toBe(null);
  });
});

describe("migração do índice do kit (estado de produção se o #117 subir antes)", () => {
  const silent = { log: () => {} };
  const collection = () => Lead.collection;
  const names = async () => (await collection().indexes()).map((i) => i.name).sort();

  beforeEach(async () => {
    await collection().drop().catch(() => {});
    await collection().createIndex({ leadSource: 1, email: 1 }, { unique: true });
  });
  afterAll(async () => {
    await collection().drop().catch(() => {});
    await Lead.createIndexes();
  });

  it("dry run não muda nada", async () => {
    await migrateIndex([], silent);
    expect(await names()).toContain("leadSource_1_email_1");
  });

  it("--apply troca o antigo pelo parcial, sem apagar documento, e a segunda vez não faz nada", async () => {
    await collection().insertOne({ kind: "material", leadSource: "planilha-inativos", email: "k@exemplo.dev" });
    const result = await migrateIndex(["--apply"], silent);
    expect(result.dropped).toEqual(["leadSource_1_email_1"]);
    expect(await names()).toContain(Lead.MATERIAL_INDEX);
    expect(await names()).not.toContain("leadSource_1_email_1");
    expect(await collection().countDocuments()).toBe(1);

    // Agora dois pedidos por WhatsApp (sem email) convivem
    await collection().insertMany([
      { kind: "pedido", leadSource: "pre-diagnostico", phone: "5555999990001" },
      { kind: "pedido", leadSource: "pre-diagnostico", phone: "5555999990002" },
    ]);
    // e o kit continua único
    await expect(collection().insertOne({ kind: "material", leadSource: "planilha-inativos", email: "k@exemplo.dev" })).rejects.toThrow(/duplicate key/);

    const again = await migrateIndex(["--apply"], silent);
    expect(again.dropped).toEqual([]);
  });
});
