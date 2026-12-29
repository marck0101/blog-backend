import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api, connectDB, createPost, models } from "../helpers.mjs";

// Totais agregados para o Dashboard-GH: GET /api/stats/summary (Bearer STATS_PULL_TOKEN)
const TOKEN = "stats-token-de-teste-0123456789";
const DIA = 86400000;
const { Subscriber } = models;

const auth = () => api().get("/api/stats/summary").set("Authorization", `Bearer ${TOKEN}`);

// createdAt/updatedAt no passado: timestamps do mongoose ignoram o valor no create
async function inscrito(email, { diasAtras = 0, ...campos } = {}) {
  const s = await Subscriber.create({ email, ...campos });
  const quando = new Date(Date.now() - diasAtras * DIA);
  await Subscriber.collection.updateOne({ _id: s._id }, { $set: { createdAt: quando, updatedAt: quando } });
  return s;
}

beforeEach(() => {
  process.env.STATS_PULL_TOKEN = TOKEN;
});
afterEach(() => {
  delete process.env.STATS_PULL_TOKEN;
});

describe("GET /api/stats/summary", () => {
  it("exige o Bearer certo; sem a variável fica fechado", async () => {
    expect((await api().get("/api/stats/summary")).status).toBe(401);
    expect((await api().get("/api/stats/summary").set("Authorization", "Bearer errado")).status).toBe(401);
    expect((await api().get("/api/stats/summary").set("Authorization", TOKEN)).status).toBe(401);
    delete process.env.STATS_PULL_TOKEN;
    expect((await auth()).status).toBe(503);
  });

  it("banco vazio: zeros e datas nulas", async () => {
    await connectDB();
    const res = await auth();
    expect(res.status).toBe(200);
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.posts).toEqual({
      publicados: 0,
      agendados: 0,
      rascunhos: 0,
      ultimo_publicado_em: null,
      proximo_agendado_em: null,
    });
    expect(res.body.inscritos).toEqual({ ativos: 0, novos_7d: 0, novos_30d: 0, cancelados_30d: 0, por_origem_30d: {} });
    expect(Number.isNaN(Date.parse(res.body.gerado_em))).toBe(false);
  });

  it("conta posts por status e acha o último publicado e o próximo agendado", async () => {
    const velho = new Date("2026-11-02T11:50:00Z");
    const novo = new Date("2026-12-21T11:50:00Z");
    const prox = new Date(Date.now() + 3 * DIA);
    const depois = new Date(Date.now() + 10 * DIA);
    await createPost({ title: "Publicado antigo", slug: "pub-antigo", status: "published", publishedAt: velho });
    await createPost({ title: "Publicado novo", slug: "pub-novo", status: "published", publishedAt: novo });
    await createPost({ title: "Agendado perto", slug: "ag-perto", status: "planned", plannedAt: prox });
    await createPost({ title: "Agendado longe", slug: "ag-longe", status: "planned", plannedAt: depois });
    await createPost({ title: "Rascunho secreto", slug: "rasc", status: "draft" });

    const { body } = await auth();
    expect(body.posts).toEqual({
      publicados: 2,
      agendados: 2,
      rascunhos: 1,
      ultimo_publicado_em: novo.toISOString(),
      proximo_agendado_em: prox.toISOString(),
    });
    // Nada de título nem slug na resposta
    expect(JSON.stringify(body)).not.toMatch(/Rascunho secreto|"rasc"|pub-novo|Publicado/);
  });

  it("conta inscritos por janela e origem, sem dado pessoal", async () => {
    await inscrito("a@teste.dev", { diasAtras: 2, source: { location: "post_topo" } });
    await inscrito("b@teste.dev", { diasAtras: 5, source: { location: "post" } });
    await inscrito("c@teste.dev", { diasAtras: 20, source: { location: "post_topo" } });
    await inscrito("d@teste.dev", { diasAtras: 20 }); // sem origem
    await inscrito("e@teste.dev", { diasAtras: 90, source: { location: "home" } }); // fora da janela
    // Cancelou há 3 dias (com data) e há 60 (fora); um antigo sem unsubscribedAt, alterado há 10 dias
    await inscrito("f@teste.dev", { diasAtras: 100, status: "unsubscribed", unsubscribedAt: new Date(Date.now() - 3 * DIA) });
    await inscrito("g@teste.dev", { diasAtras: 100, status: "unsubscribed", unsubscribedAt: new Date(Date.now() - 60 * DIA) });
    await inscrito("h@teste.dev", { diasAtras: 10, status: "unsubscribed" });

    const { body } = await auth();
    expect(body.inscritos).toEqual({
      ativos: 5,
      novos_7d: 2,
      novos_30d: 5,
      cancelados_30d: 2,
      por_origem_30d: { post_topo: 2, post: 1, sem_registro: 2 },
    });
    expect(JSON.stringify(body)).not.toMatch(/@teste\.dev|_id|token/);
  });
});
