import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const AudienceList = require("../../app/models/audienceList.model");
const { nameKey, findCollisions, main } = require("../../scripts/migrate-audience-name-index");

// R-LIST-01: troca do índice do nome dos públicos (strength 2 → 1)

describe("comparação de nomes", () => {
  it("ignora acento, maiúscula e espaço nas pontas", () => {
    expect(nameKey("  Evento São Paulo ")).toBe(nameKey("evento sao paulo"));
    expect(nameKey("Promoção")).toBe(nameKey("PROMOCAO"));
    expect(nameKey("Clientes 2025")).not.toBe(nameKey("Clientes 2026"));
  });

  it("agrupa só o que colide", () => {
    const groups = findCollisions([{ name: "São Paulo" }, { name: "Sao Paulo" }, { name: "Rio" }, { name: "rio " }, { name: "Recife" }]);
    expect(groups.map((g) => g.map((l) => l.name))).toEqual([["São Paulo", "Sao Paulo"], ["Rio", "rio "]]);
  });
});

describe("migração do índice (banco em memória, estado de produção antes da troca)", () => {
  const silent = { log: () => {} };
  const collection = () => AudienceList.collection;
  const nameIndexes = async () =>
    (await collection().indexes()).filter((i) => i.key?.name).map((i) => `${i.name}:${i.collation?.strength}`).sort();

  // Começa cada teste como em produção hoje: só o índice antigo (strength 2)
  beforeAll(() => AudienceList.init());
  beforeEach(async () => {
    await collection().drop().catch(() => {});
    await collection().createIndex({ name: 1 }, { unique: true, collation: { locale: "pt", strength: 2 } });
  });
  // O banco em memória é o mesmo para todos os arquivos: sai sem deixar o índice antigo
  afterAll(async () => {
    await collection().drop().catch(() => {});
    await AudienceList.createIndexes();
  });

  it("dry run não mexe em nada", async () => {
    await collection().insertMany([{ name: "Clientes" }, { name: "Evento" }]);
    const result = await main([], silent);
    expect(result).toMatchObject({ lists: 2, created: false, dropped: [] });
    expect(await nameIndexes()).toEqual(["name_1:2"]);
  });

  it("--apply com nomes que colidem (inclusive na lixeira): recusa e deixa o índice antigo", async () => {
    await collection().insertMany([{ name: "Evento São Paulo" }, { name: "Evento Sao Paulo", deletedAt: new Date() }]);
    const result = await main(["--apply"], silent);
    expect(result.refused).toBe(true);
    expect(result.collisions).toHaveLength(1);
    expect(await nameIndexes()).toEqual(["name_1:2"]);
  });

  it("--apply sem colisão: cria o novo, apaga o antigo e passa a recusar 'Sao' × 'São'", async () => {
    await collection().insertMany([{ name: "Evento São Paulo" }, { name: "Clientes" }]);
    const result = await main(["--apply"], silent);
    expect(result).toMatchObject({ created: true, dropped: ["name_1"] });
    expect(await nameIndexes()).toEqual(["name_unico_sem_acento:1"]);
    await expect(collection().insertOne({ name: "evento sao paulo" })).rejects.toMatchObject({ code: 11000 });
  });

  it("rodar de novo depois de pronto não muda nada", async () => {
    await main(["--apply"], silent);
    const again = await main(["--apply"], silent);
    expect(again).toMatchObject({ created: false, dropped: [] });
    expect(await nameIndexes()).toEqual(["name_unico_sem_acento:1"]);
  });

  it("o app já criou o novo no deploy: só apaga o antigo", async () => {
    await collection().createIndex({ name: 1 }, { unique: true, name: "name_unico_sem_acento", collation: { locale: "pt", strength: 1 } });
    const result = await main(["--apply"], silent);
    expect(result).toMatchObject({ created: false, dropped: ["name_1"] });
    expect(mongoose.connection.readyState).toBe(1); // usou a conexão dos testes e não desconectou
  });
});
