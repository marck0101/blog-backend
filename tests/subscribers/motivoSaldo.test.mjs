import { describe, expect, it } from "vitest";
import { api, asAdmin, models } from "../helpers.mjs";

const { Subscriber } = models;
const cache = (await import("node:module")).createRequire(import.meta.url)("../../app/utils/ttlCache");

// P-20261207-08 item c: motivo do cancelamento, origem/UTM da inscrição e saldo mensal

const DAY = 86400000;
const ago = (d) => new Date(Date.now() - d * DAY);

describe("motivo do cancelamento (R-SUB-10)", () => {
  it("link do e-mail grava motivo 'email'", async () => {
    const sub = await Subscriber.create({ email: "link@x.dev" });
    const res = await api().post(`/api/subscribers/unsubscribe/${sub.token}`).send({});
    expect(res.status).toBe(200);
    const saved = await Subscriber.findById(sub._id);
    expect(saved.status).toBe("unsubscribed");
    expect(saved.unsubscribeReason).toBe("email");
    expect(saved.unsubscribedAt).toBeInstanceOf(Date);
  });

  it("botão do Gmail (One-Click) também conta como 'email'", async () => {
    const sub = await Subscriber.create({ email: "gmail@x.dev" });
    await api()
      .post(`/api/subscribers/unsubscribe/${sub.token}`)
      .type("form")
      .send("List-Unsubscribe=One-Click");
    expect((await Subscriber.findById(sub._id)).unsubscribeReason).toBe("email");
  });

  it("painel: cancelar grava data e motivo 'painel' (antes a data ficava vazia)", async () => {
    const admin = await asAdmin();
    const sub = await Subscriber.create({ email: "painel@x.dev" });
    const res = await admin.patch(`/api/subscribers/${sub._id}`).send({ status: "unsubscribed" });
    expect(res.status).toBe(200);
    const saved = await Subscriber.findById(sub._id);
    expect(saved.unsubscribeReason).toBe("painel");
    expect(saved.unsubscribedAt).toBeInstanceOf(Date);
  });

  it("painel: limpeza da lista grava motivo 'limpeza'", async () => {
    const admin = await asAdmin();
    const sub = await Subscriber.create({ email: "invalido@x.dev" });
    await admin.patch(`/api/subscribers/${sub._id}`).send({ status: "unsubscribed", unsubscribeReason: "limpeza" });
    expect((await Subscriber.findById(sub._id)).unsubscribeReason).toBe("limpeza");
  });

  it("salvar de novo um cancelado não muda a data nem o motivo", async () => {
    const admin = await asAdmin();
    const at = ago(10);
    const sub = await Subscriber.create({ email: "antigo@x.dev", status: "unsubscribed", unsubscribedAt: at, unsubscribeReason: "email" });
    await admin.patch(`/api/subscribers/${sub._id}`).send({ status: "unsubscribed", notes: "ok" });
    const saved = await Subscriber.findById(sub._id);
    expect(saved.unsubscribeReason).toBe("email");
    expect(saved.unsubscribedAt.getTime()).toBe(at.getTime());
  });

  it("reativar pelo painel ou pelo formulário limpa motivo e data", async () => {
    const admin = await asAdmin();
    const a = await Subscriber.create({ email: "volta1@x.dev", status: "unsubscribed", unsubscribedAt: ago(1), unsubscribeReason: "painel" });
    await admin.patch(`/api/subscribers/${a._id}`).send({ status: "active" });
    const savedA = await Subscriber.findById(a._id);
    expect(savedA.unsubscribeReason).toBeNull();
    expect(savedA.unsubscribedAt).toBeNull();

    await Subscriber.create({ email: "volta2@x.dev", status: "unsubscribed", unsubscribedAt: ago(1), unsubscribeReason: "email" });
    await api().post("/api/subscribers").send({ email: "volta2@x.dev", categories: [] });
    expect((await Subscriber.findOne({ email: "volta2@x.dev" })).unsubscribeReason).toBeNull();
  });

  it("motivo desconhecido: 422; assinante inexistente: 404", async () => {
    const admin = await asAdmin();
    const sub = await Subscriber.create({ email: "x@x.dev" });
    expect((await admin.patch(`/api/subscribers/${sub._id}`).send({ status: "unsubscribed", unsubscribeReason: "raiva" })).status).toBe(422);
    expect((await admin.patch("/api/subscribers/507f1f77bcf86cd799439011").send({ notes: "x" })).status).toBe(404);
  });
});

describe("origem/UTM da inscrição", () => {
  it("guarda utm_content e utm_term além de source, medium e campaign", async () => {
    const res = await api()
      .post("/api/subscribers")
      .send({
        email: "utm@x.dev",
        categories: [],
        source: { location: "post", utmSource: "linkedin", utmMedium: "social", utmCampaign: "post-medir", utmContent: "comentario-fixado", utmTerm: "x" },
      });
    expect(res.status).toBe(201);
    const saved = await Subscriber.findOne({ email: "utm@x.dev" }).lean();
    expect(saved.source).toMatchObject({ utmSource: "linkedin", utmMedium: "social", utmCampaign: "post-medir", utmContent: "comentario-fixado", utmTerm: "x" });
  });
});

describe("Métricas: saldo mensal e saídas por motivo", () => {
  async function seed() {
    const sub = (email, extra) => ({ email, status: "active", tier: "free", token: email, createdAt: ago(200), updatedAt: ago(200), unsubscribedAt: null, source: {}, ...extra });
    await Subscriber.collection.insertMany([
      sub("n1@x.com", { createdAt: ago(0), source: { location: "post", utmSource: "linkedin", utmMedium: "social" } }),
      sub("n2@x.com", { createdAt: ago(0), source: { location: "home", utmSource: "linkedin", utmMedium: "social" } }),
      sub("n3@x.com", { createdAt: ago(0), source: { location: "home", utmSource: "newsletter", utmMedium: "email" } }),
      sub("s1@x.com", { status: "unsubscribed", unsubscribedAt: ago(0), updatedAt: ago(0), unsubscribeReason: "email" }),
      sub("s2@x.com", { status: "unsubscribed", unsubscribedAt: ago(0), updatedAt: ago(0), unsubscribeReason: "limpeza" }),
      sub("s3@x.com", { status: "unsubscribed", updatedAt: ago(0) }), // legado: sem data nem motivo
      sub("velho@x.com", { status: "unsubscribed", unsubscribedAt: ago(800), updatedAt: ago(800), unsubscribeReason: "email" }), // fora
    ]);
  }

  it("mês atual: 3 entradas, 3 saídas por motivo, saldo 0; meses sem movimento vêm com zero", async () => {
    await seed();
    const admin = await asAdmin();
    const res = await admin.get("/api/metrics/subscribers/monthly?months=6");
    expect(res.status).toBe(200);
    expect(res.body.months).toHaveLength(6);
    const current = res.body.months.at(-1);
    expect(current).toMatchObject({ new: 3, unsubscribed: 3, net: 0 });
    expect(current.byReason).toEqual({ email: 1, painel: 0, limpeza: 1, "sem-registro": 1 });
    expect(res.body.months[0]).toMatchObject({ new: 0, unsubscribed: 0, net: 0 });
    expect(res.body.months.map((m) => m.month)).toEqual([...res.body.months.map((m) => m.month)].sort());
  });

  it("months fora do intervalo é ajustado (1 a 24)", async () => {
    const admin = await asAdmin();
    expect((await admin.get("/api/metrics/subscribers/monthly?months=99")).body.months).toHaveLength(24);
    expect((await admin.get("/api/metrics/subscribers/monthly?months=0")).body.months).toHaveLength(12);
  });

  it("sem login: 401", async () => {
    expect((await api().get("/api/metrics/subscribers/monthly")).status).toBe(401);
  });

  it("overview traz saídas por motivo e origem/meio da UTM", async () => {
    cache.clear();
    await seed();
    const admin = await asAdmin();
    const res = await admin.get("/api/metrics/overview?days=30");
    expect(res.body.audience.unsubscribedByReason).toEqual({ email: 1, painel: 0, limpeza: 1, "sem-registro": 1 });
    expect(res.body.sources.byUtmSourceMedium).toEqual([
      { key: "linkedin / social", count: 2 },
      { key: "newsletter / email", count: 1 },
    ]);
  });
});
