import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";
import { api, asAdmin, connectDB } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const Poll = require("../../app/models/poll.model");
const RateLimit = require("../../app/models/ratelimit.model");
const AdminAuditLog = require("../../app/models/adminAuditLog.model");
const { forgetPublic } = require("../../app/routes/settings.routes");

beforeEach(() => forgetPublic());

const make = async (overrides = {}) => {
  await connectDB();
  return Poll.create({
    key: "uso-de-utm",
    question: "Você já usa UTM nas campanhas?",
    options: [
      { id: "a", label: "Sim" },
      { id: "b", label: "Às vezes" },
      { id: "c", label: "Não" },
    ],
    ...overrides,
  });
};

// Voto de um "IP" diferente a cada chamada, para não esbarrar no limite
let n = 0;
const vote = (key, optionId, ip = `10.0.0.${++n}`) => api().post(`/api/polls/${key}/vote`).set("X-Real-IP", ip).send({ optionId });

// Seção 27 do SISTEMA.md (R-POLL-01 a R-POLL-06)
describe("enquete: público", () => {
  it("GET devolve pergunta, opções e total, sem contagem por opção, com cache curto", async () => {
    await make();
    const res = await api().get("/api/polls/uso-de-utm");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      key: "uso-de-utm",
      question: "Você já usa UTM nas campanhas?",
      options: [
        { id: "a", label: "Sim" },
        { id: "b", label: "Às vezes" },
        { id: "c", label: "Não" },
      ],
      total: 0,
      percentages: null,
    });
    expect(res.headers["cache-control"]).toContain("s-maxage=60");
  });

  it("voto soma 1 na opção e devolve o resultado", async () => {
    await make();
    const res = await vote("uso-de-utm", "b");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ total: 1, percentages: null, voted: "b" });
    const doc = await Poll.findOne({ key: "uso-de-utm" }).lean();
    expect(doc.options.map((o) => o.count)).toEqual([0, 1, 0]);
  });

  it("votos simultâneos não se perdem (atômico)", async () => {
    await make();
    await Promise.all(Array.from({ length: 4 }, () => vote("uso-de-utm", "a")));
    const doc = await Poll.findOne({ key: "uso-de-utm" }).lean();
    expect(doc.options[0].count).toBe(4);
  });

  it("opção inválida: 422 e nada muda", async () => {
    await make();
    expect((await vote("uso-de-utm", "z")).status).toBe(422);
    expect((await api().post("/api/polls/uso-de-utm/vote").send({})).status).toBe(422);
    expect((await Poll.findOne({ key: "uso-de-utm" }).lean()).options.every((o) => o.count === 0)).toBe(true);
  });

  it("opção que a enquete não tem (d numa de 3) é 422", async () => {
    await make();
    expect((await vote("uso-de-utm", "d")).status).toBe(422);
  });

  it("enquete inativa ou inexistente: 404 no GET e no voto", async () => {
    await make({ active: false });
    expect((await api().get("/api/polls/uso-de-utm")).status).toBe(404);
    expect((await vote("uso-de-utm", "a")).status).toBe(404);
    expect((await api().get("/api/polls/nao-existe")).status).toBe(404);
    expect((await vote("nao-existe", "a")).status).toBe(404);
  });

  it("R-POLL-02: % só a partir de 20 votos", async () => {
    await make({
      options: [
        { id: "a", label: "Sim", count: 9 },
        { id: "b", label: "Não", count: 9 },
      ],
    });
    const before = await api().get("/api/polls/uso-de-utm");
    expect(before.body).toMatchObject({ total: 18, percentages: null });
    expect(JSON.stringify(before.body)).not.toContain("count");

    expect((await vote("uso-de-utm", "a")).body.percentages).toBeNull(); // 19
    const at20 = await vote("uso-de-utm", "a");
    expect(at20.body.total).toBe(20);
    expect(at20.body.percentages).toEqual({ a: 55, b: 45 });
  });

  it("R-POLL-03: 6º voto do mesmo IP em 10 min é 429, outro IP passa e o limite vale entre enquetes", async () => {
    await make();
    await make({ key: "outra-enquete" });
    for (let i = 0; i < 5; i++) expect((await vote(i % 2 ? "outra-enquete" : "uso-de-utm", "a", "9.9.9.9")).status).toBe(201);
    const blocked = await vote("uso-de-utm", "a", "9.9.9.9");
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect((await vote("uso-de-utm", "a", "8.8.8.8")).status).toBe(201);
    const doc = await Poll.findOne({ key: "uso-de-utm" }).lean();
    expect(doc.options[0].count).toBe(3 + 1);
  });

  it("R-POLL-03: o limite guarda o IP só como hash, com validade", async () => {
    await make();
    await vote("uso-de-utm", "a", "7.7.7.7");
    const keys = await RateLimit.find({ key: /^poll:/ }).lean();
    expect(keys).toHaveLength(1);
    expect(keys[0].key).not.toContain("7.7.7.7");
    expect(keys[0].key).toMatch(/^poll:[a-f0-9]{16}$/);
    expect(keys[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("R-POLL-01: o documento depois do voto não tem IP, cookie, user-agent nem hora de voto", async () => {
    await make();
    await api().post("/api/polls/uso-de-utm/vote").set("X-Real-IP", "1.2.3.4").set("User-Agent", "Teste/1.0").set("Cookie", "id=abc").send({ optionId: "a" });
    const doc = await Poll.findOne({ key: "uso-de-utm" }).lean();
    expect(Object.keys(doc).sort()).toEqual(["__v", "_id", "active", "createdAt", "key", "options", "question", "updatedAt"]);
    for (const o of doc.options) expect(Object.keys(o).sort()).toEqual(["count", "id", "label"]);
    const raw = JSON.stringify(doc);
    expect(raw).not.toMatch(/1\.2\.3\.4|Teste\/1\.0|abc/);
    expect(Object.keys(Poll.schema.paths).join(" ")).not.toMatch(/ip|agent|cookie|voter|votedAt/i);
  });

  it("R-POLL-05: com o recurso desligado, 404", async () => {
    await make();
    const admin = await asAdmin();
    await admin.patch("/api/settings/features").send({ polls: false });
    forgetPublic();
    expect((await api().get("/api/polls/uso-de-utm")).status).toBe(404);
    expect((await vote("uso-de-utm", "a")).status).toBe(404);
  });
});

describe("enquete: painel", () => {
  it("sem login, 401 em tudo", async () => {
    const poll = await make();
    expect((await api().get("/api/polls/admin")).status).toBe(401);
    expect((await api().post("/api/polls/admin").send({ key: "abc", question: "Pergunta?", options: ["a", "b"] })).status).toBe(401);
    expect((await api().patch(`/api/polls/admin/${poll._id}`).send({ active: false })).status).toBe(401);
    expect((await api().delete(`/api/polls/admin/${poll._id}`)).status).toBe(401);
  });

  it("cria, lista com contagem, edita, desliga e exclui, com registro de ações", async () => {
    const admin = await asAdmin();
    const created = await admin.post("/api/polls/admin").send({ key: "teste-poll", question: "Qual canal você usa mais?", options: ["Instagram", "LinkedIn"] });
    expect(created.status).toBe(201);
    expect(created.body.options).toEqual([
      { id: "a", label: "Instagram", count: 0, percent: 0 },
      { id: "b", label: "LinkedIn", count: 0, percent: 0 },
    ]);

    await vote("teste-poll", "b");
    const list = await admin.get("/api/polls/admin");
    expect(list.body.polls[0]).toMatchObject({ key: "teste-poll", total: 1 });
    expect(list.body.polls[0].options[1]).toMatchObject({ count: 1, percent: 100 });

    const edited = await admin.patch(`/api/polls/admin/${created.body._id}`).send({ question: "Qual canal mais?", options: ["Insta", "Linked"], active: false });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ question: "Qual canal mais?", active: false });
    expect(edited.body.options[1]).toMatchObject({ label: "Linked", count: 1 });
    expect((await api().get("/api/polls/teste-poll")).status).toBe(404);

    const wrongSize = await admin.patch(`/api/polls/admin/${created.body._id}`).send({ options: ["a", "b", "c"] });
    expect(wrongSize.status).toBe(422);

    expect((await admin.delete(`/api/polls/admin/${created.body._id}`)).status).toBe(200);
    expect(await Poll.countDocuments()).toBe(0);

    const log = await AdminAuditLog.find({ action: /^poll\./ }).sort({ at: 1 }).lean();
    expect(log.map((e) => e.action)).toEqual(["poll.create", "poll.update", "poll.delete"]);
    expect(log[0].target).toMatchObject({ type: "poll", label: "teste-poll" });
  });

  it("valida chave, quantidade de opções e duplicada", async () => {
    const admin = await asAdmin();
    const body = { key: "ok-chave", question: "Pergunta válida?", options: ["Sim", "Não"] };
    expect((await admin.post("/api/polls/admin").send({ ...body, key: "Chave Ruim" })).status).toBe(422);
    expect((await admin.post("/api/polls/admin").send({ ...body, key: "ab" })).status).toBe(422);
    expect((await admin.post("/api/polls/admin").send({ ...body, key: "admin" })).status).toBe(422);
    expect((await admin.post("/api/polls/admin").send({ ...body, options: ["Só uma"] })).status).toBe(422);
    expect((await admin.post("/api/polls/admin").send({ ...body, options: ["1", "2", "3", "4", "5"] })).status).toBe(422);
    expect((await admin.post("/api/polls/admin").send(body)).status).toBe(201);
    expect((await admin.post("/api/polls/admin").send(body)).status).toBe(409);
  });
});
