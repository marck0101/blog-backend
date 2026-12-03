import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPost, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const { exportDatabase, insideRepo } = require("../../scripts/backup-db");
const { restoreDatabase, verifyBackup, assertSafeTarget, dbNameFromUri } = require("../../scripts/restore-db");
const { EJSON } = mongoose.mongo.BSON;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "blog-backup-"));
const RESTORE_DB = "blog_restore_teste";
const restoreDb = () => mongoose.connection.client.db(RESTORE_DB);

afterEach(async () => {
  await restoreDb().dropDatabase();
});

async function seed() {
  await createPost({ title: "Post do backup", content: "<p>texto</p>" });
  const Subscriber = mongoose.model("Subscriber");
  await Subscriber.create({ email: "leitor@example.com", status: "active", source: "blog" });
  // o mongoose cria os índices em segundo plano: espera todos antes de comparar
  // (allSettled: o modelo de assinante declara o índice de email duas vezes e o init acusa conflito)
  await Promise.allSettled(mongoose.modelNames().map((n) => mongoose.model(n).init()));
}

const dump = async (db, name) =>
  (await db.collection(name).find({}, { sort: { _id: 1 } }).toArray()).map((d) => EJSON.stringify(d, { relaxed: false }));

describe("backup e restauração do banco", () => {
  it("o que sai no backup volta igual: documentos (ObjectId e Date), contagens e índices", async () => {
    await seed();
    const src = mongoose.connection.db;
    const dir = tmp();
    const manifest = await exportDatabase(src, dir, { label: "dev" });
    expect(manifest.collections.length).toBeGreaterThan(0);
    expect(JSON.stringify(manifest)).not.toMatch(/mongodb:\/\//); // o manifest nunca guarda a URI

    const report = await restoreDatabase(restoreDb(), dir);
    for (const c of manifest.collections) {
      expect(await dump(restoreDb(), c.name)).toEqual(await dump(src, c.name));
      const names = (db) => db.collection(c.name).indexes().then((l) => l.map((i) => i.name).sort());
      expect(await names(restoreDb())).toEqual(await names(src));
    }
    expect(report.every((r) => r.expected === r.restored)).toBe(true);
    const post = await restoreDb().collection("blogposts").findOne({});
    expect(post._id).toBeInstanceOf(mongoose.mongo.ObjectId);
    expect(post.createdAt).toBeInstanceOf(Date);
  });

  it("arquivo alterado depois do backup é recusado antes de gravar", async () => {
    await seed();
    const dir = tmp();
    const manifest = await exportDatabase(mongoose.connection.db, dir);
    fs.appendFileSync(path.join(dir, manifest.collections[0].file), "x");
    expect(() => verifyBackup(dir)).toThrow(/alterado ou corrompido/);
    await expect(restoreDatabase(restoreDb(), dir)).rejects.toThrow(/alterado ou corrompido/);
  });

  it("não restaura em cima de coleção que já existe, a não ser com drop", async () => {
    await seed();
    const dir = tmp();
    await exportDatabase(mongoose.connection.db, dir);
    await restoreDatabase(restoreDb(), dir);
    await expect(restoreDatabase(restoreDb(), dir)).rejects.toThrow(/já existe/);
    await expect(restoreDatabase(restoreDb(), dir, { drop: true })).resolves.toBeTruthy();
  });

  it("recusa pasta de saída dentro do repositório (o backup tem dado pessoal)", async () => {
    const repo = path.resolve(__dirname, "..", "..");
    expect(insideRepo(path.join(repo, "backups"))).toBe(true);
    expect(insideRepo(os.tmpdir())).toBe(false);
    await expect(exportDatabase(mongoose.connection.db, path.join(repo, "backups"))).rejects.toThrow(/fora dele/);
  });

  it("só restaura em banco de teste: nunca no DEV nem no PROD", () => {
    const prod = "mongodb+srv://u:p@cluster.x.mongodb.net/blog?retryWrites=true";
    const dev = "mongodb+srv://u:p@cluster.x.mongodb.net/blog_dev";
    expect(() => assertSafeTarget("", { prod, dev })).toThrow(/MONGO_URI_RESTORE/);
    expect(() => assertSafeTarget(prod, { prod, dev })).toThrow(/igual ao banco/);
    expect(() => assertSafeTarget(`${dev}/`, { prod, dev })).toThrow(/igual ao banco/);
    expect(() => assertSafeTarget("mongodb+srv://u:p@cluster.x.mongodb.net/outro", { prod, dev })).toThrow(/restore/);
    expect(() => assertSafeTarget("mongodb+srv://u:p@cluster.x.mongodb.net/blog_restore_teste", { prod, dev })).not.toThrow();
    expect(dbNameFromUri("mongodb://127.0.0.1:27017/blog_restore?x=1")).toBe("blog_restore");
  });
});
