/**
 * Restauração de um backup do scripts/backup-db.js num banco de TESTE, para provar que o backup
 * volta inteiro. Nunca restaura em cima do DEV nem do PROD.
 *
 * Uso:
 *   $env:MONGO_URI_RESTORE = "mongodb+srv://.../blog_restore_teste"   # banco vazio, só para o teste
 *   node scripts/restore-db.js C:\backups\blog\blog-prod-20261130-0900            # simulação: confere o backup
 *   node scripts/restore-db.js C:\backups\blog\blog-prod-20261130-0900 --apply    # restaura e confere
 *   ... --apply --drop   apaga antes as coleções que já existirem no banco de teste
 *
 * Travas:
 * - o destino vem só de MONGO_URI_RESTORE, e o script recusa se for igual a MONGO_URI_PROD ou MONGO_URI_DEV;
 * - o nome do banco de destino precisa ter "restore" ou "teste";
 * - confere o sha256 de cada arquivo antes de gravar, e a contagem de cada coleção depois.
 *
 * Em desastre de verdade: restaure num banco novo, confira, e só então troque a MONGO_URI_PROD na Vercel
 * (docs/OPERACAO.md). Assim a troca é reversível.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const readline = require("readline");
const mongoose = require("mongoose");

const { EJSON } = mongoose.mongo.BSON;
const BATCH = 500;

/** Nome do banco na URI (mongodb://host/<nome>?...) */
function dbNameFromUri(uri = "") {
  const m = uri.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

/** Lança erro se o destino não for um banco de teste seguro */
function assertSafeTarget(target, { prod = process.env.MONGO_URI_PROD, dev = process.env.MONGO_URI_DEV } = {}) {
  if (!target) throw new Error("Defina MONGO_URI_RESTORE com um banco vazio, só para o teste.");
  const norm = (u) => (u || "").trim().replace(/\/+$/, "");
  if ([prod, dev].filter(Boolean).some((u) => norm(u) === norm(target))) {
    throw new Error("MONGO_URI_RESTORE é igual ao banco DEV ou PROD. Restauração recusada.");
  }
  const name = dbNameFromUri(target);
  if (!/restore|teste/i.test(name)) {
    throw new Error(`O banco de destino ("${name || "sem nome"}") precisa ter "restore" ou "teste" no nome.`);
  }
}

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Confere o manifest e o sha256 dos arquivos. Devolve o manifest. */
function verifyBackup(dir) {
  const mf = path.join(dir, "manifest.json");
  if (!fs.existsSync(mf)) throw new Error(`Sem manifest.json em ${dir}`);
  const manifest = JSON.parse(fs.readFileSync(mf, "utf8"));
  for (const c of manifest.collections) {
    const file = path.join(dir, c.file);
    if (!fs.existsSync(file)) throw new Error(`Falta o arquivo ${c.file}`);
    if (sha256(file) !== c.sha256) throw new Error(`Arquivo alterado ou corrompido: ${c.file}`);
  }
  return manifest;
}

/** Restaura o backup de `dir` em `db` (driver nativo). Devolve [{ name, expected, restored }]. */
async function restoreDatabase(db, dir, { drop = false } = {}) {
  const manifest = verifyBackup(dir);
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const report = [];
  for (const c of manifest.collections) {
    if (existing.has(c.name)) {
      if (!drop) throw new Error(`A coleção ${c.name} já existe no destino. Use um banco vazio ou --drop.`);
      await db.collection(c.name).drop();
    }
    const col = db.collection(c.name);
    await db.createCollection(c.name);
    const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, c.file)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    let batch = [];
    for await (const line of rl) {
      if (!line.trim()) continue;
      batch.push(EJSON.parse(line, { relaxed: false }));
      if (batch.length >= BATCH) {
        await col.insertMany(batch, { ordered: true });
        batch = [];
      }
    }
    if (batch.length) await col.insertMany(batch, { ordered: true });
    for (const idx of c.indexes || []) {
      const { key, v, ns, ...opts } = idx;
      await col.createIndex(key, opts);
    }
    const restored = await col.countDocuments();
    report.push({ name: c.name, expected: c.count, restored });
  }
  const wrong = report.filter((r) => r.expected !== r.restored);
  if (wrong.length) throw new Error(`Contagem diferente em: ${wrong.map((r) => `${r.name} (${r.restored}/${r.expected})`).join(", ")}`);
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir) throw new Error("Informe a pasta do backup.");
  const manifest = verifyBackup(path.resolve(dir));
  const total = manifest.collections.reduce((s, c) => s + c.count, 0);
  console.log(`Backup de ${manifest.createdAt} (${manifest.label}): ${manifest.collections.length} coleções, ${total} documentos. Arquivos íntegros.`);
  if (!args.includes("--apply")) {
    console.log("Simulação: nada foi gravado. Use --apply para restaurar no banco de teste.");
    return;
  }
  const target = process.env.MONGO_URI_RESTORE;
  assertSafeTarget(target);
  await mongoose.connect(target, { serverSelectionTimeoutMS: 10000 });
  try {
    const report = await restoreDatabase(mongoose.connection.db, path.resolve(dir), { drop: args.includes("--drop") });
    for (const r of report) console.log(`  ${r.name}: ${r.restored}/${r.expected}`);
    console.log(`Restauração conferida em "${mongoose.connection.db.databaseName}". Anote a data em docs/OPERACAO.md e apague o banco de teste.`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}

module.exports = { restoreDatabase, verifyBackup, assertSafeTarget, dbNameFromUri };
