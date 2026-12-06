import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { COLLATION_PT, pickSort, sortedFind } = require("../../app/utils/listSort");
const { Subscriber } = models;

describe("pickSort", () => {
  const sorts = { recentes: {}, nome: {} };
  it("devolve a chave pedida quando existe", () => expect(pickSort(sorts, "nome")).toBe("nome"));
  it("chave desconhecida, vazia ou ausente cai na primeira (padrão)", () => {
    expect(pickSort(sorts, "xyz")).toBe("recentes");
    expect(pickSort(sorts, "")).toBe("recentes");
    expect(pickSort(sorts, undefined)).toBe("recentes");
  });
  it("não aceita chave herdada do Object (toString, __proto__)", () => {
    expect(pickSort(sorts, "toString")).toBe("recentes");
    expect(pickSort(sorts, "__proto__")).toBe("recentes");
  });
});

describe("sortedFind", () => {
  const seed = () =>
    Subscriber.create([
      { email: "c@x.dev", name: "Zeca" },
      { email: "a@x.dev", name: "álvaro" },
      { email: "b@x.dev", name: "   " },
      { email: "d@x.dev", name: "Bruno" },
    ]);

  it("ordenação simples com paginação e exclusão de campos", async () => {
    await seed();
    const def = { sort: { email: 1 } };
    const page = await sortedFind(Subscriber, {}, def, { skip: 1, limit: 2, exclude: ["token"] });
    expect(page.map((s) => s.email)).toEqual(["b@x.dev", "c@x.dev"]);
    expect(page[0]).not.toHaveProperty("token");
  });

  it("collation pt ignora acento e caixa (álvaro antes de Bruno)", async () => {
    await seed();
    const def = { sort: { name: 1, _id: 1 }, collation: COLLATION_PT };
    const list = await sortedFind(Subscriber, { name: { $ne: "   " } }, def);
    expect(list.map((s) => s.name)).toEqual(["álvaro", "Bruno", "Zeca"]);
  });

  it("emptyLast manda nome em branco para o fim e não vaza o campo auxiliar", async () => {
    await seed();
    const def = { sort: { name: 1, _id: 1 }, collation: COLLATION_PT, emptyLast: "name" };
    const list = await sortedFind(Subscriber, {}, def);
    expect(list.map((s) => s.email)).toEqual(["a@x.dev", "d@x.dev", "c@x.dev", "b@x.dev"]);
    expect(list[0]).not.toHaveProperty("_emptyLast");
  });

  it("addFields ordena por campo calculado, some da resposta e respeita exclude/skip/limit", async () => {
    await seed();
    const def = { sort: { tam: -1, _id: 1 }, addFields: { tam: { $strLenCP: "$email" } } };
    const list = await sortedFind(Subscriber, { email: { $ne: "d@x.dev" } }, def, { skip: 1, limit: 1, exclude: ["notes"] });
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty("tam");
    expect(list[0]).not.toHaveProperty("notes");
  });

  it("filtro com id em texto é convertido para ObjectId no pipeline", async () => {
    const [first] = await seed();
    const def = { sort: { _id: 1 }, emptyLast: "name" };
    const list = await sortedFind(Subscriber, { _id: String(first._id) }, def);
    expect(list.map((s) => s.email)).toEqual(["c@x.dev"]);
  });
});
