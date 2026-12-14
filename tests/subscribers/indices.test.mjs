import { describe, expect, it } from "vitest";
import { models } from "../helpers.mjs";

const { Subscriber } = models;

// O `unique: true` do campo já cria o índice email_1. Um `schema.index({ email: 1 })`
// a mais fazia o Mongoose avisar "Duplicate schema index" em toda subida.
describe("índices do assinante", () => {
  it("há um só índice de email, e ele é único", () => {
    const deEmail = Subscriber.schema.indexes().filter(([campos]) => Object.keys(campos).join() === "email");
    expect(deEmail).toHaveLength(1);
    expect(deEmail[0][1]).toMatchObject({ unique: true });
  });

  it("email repetido (mesmo com maiúsculas) é recusado pelo banco", async () => {
    await Subscriber.syncIndexes();
    await Subscriber.create({ email: "repetido@x.dev" });
    await expect(Subscriber.create({ email: "Repetido@X.dev" })).rejects.toMatchObject({ code: 11000 });
  });
});
