import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { subscribeEmail } = require("../../app/services/subscription.service");
const { Subscriber } = models;

// R-SUB-02 / R-SUB-03: inscrição pública
describe("subscribeEmail", () => {
  it("email novo cria assinante ativo com categorias, nome e origem", async () => {
    const sub = await subscribeEmail({ email: "novo@x.dev", name: "Novo", categories: ["tecnologia"], source: { location: "home" } });
    const saved = await Subscriber.findById(sub._id).lean();
    expect(saved).toMatchObject({ email: "novo@x.dev", name: "Novo", status: "active", categories: ["tecnologia"] });
    expect(saved.source.location).toBe("home");
    expect(saved.token).toBeTruthy();
  });

  it("assinante ativo não é alterado (categorias, nome e origem ficam)", async () => {
    await Subscriber.create({ email: "ativo@x.dev", name: "Antigo", categories: ["growth"], source: { location: "post" } });
    const sub = await subscribeEmail({ email: "ativo@x.dev", name: "Outro", categories: ["tecnologia"], source: { location: "home" } });
    expect(sub.categories).toEqual(["growth"]);
    const saved = await Subscriber.findOne({ email: "ativo@x.dev" }).lean();
    expect(saved).toMatchObject({ name: "Antigo", categories: ["growth"] });
    expect(saved.source.location).toBe("post");
    expect(await Subscriber.countDocuments()).toBe(1);
  });

  it("quem cancelou volta a ativo com as categorias novas e zera o cancelamento", async () => {
    const old = await Subscriber.create({
      email: "volta@x.dev",
      name: "Antigo",
      categories: ["growth"],
      status: "unsubscribed",
      unsubscribedAt: new Date("2026-01-01"),
    });
    await subscribeEmail({ email: "volta@x.dev", name: "Novo Nome", categories: ["tecnologia"], source: { location: "home" } });
    const saved = await Subscriber.findById(old._id).lean();
    expect(saved).toMatchObject({ status: "active", name: "Novo Nome", categories: ["tecnologia"], unsubscribedAt: null, unsubscribeCampaign: null });
    expect(saved.source.location).toBe("home");
  });

  it("reativação sem nome nem origem mantém os que já havia", async () => {
    await Subscriber.create({ email: "r@x.dev", name: "Fica", status: "unsubscribed", source: { location: "post" } });
    await subscribeEmail({ email: "r@x.dev" });
    const saved = await Subscriber.findOne({ email: "r@x.dev" }).lean();
    expect(saved).toMatchObject({ status: "active", name: "Fica", categories: [] });
    expect(saved.source.location).toBe("post");
  });

  it("acha o cadastro ignorando caixa e espaços no email", async () => {
    await Subscriber.create({ email: "caixa@x.dev" });
    await subscribeEmail({ email: "  CAIXA@x.dev " });
    expect(await Subscriber.countDocuments()).toBe(1);
  });
});
