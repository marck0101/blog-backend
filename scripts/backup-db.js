/**
 * Backup do banco: uma cópia de todas as coleções, só leitura na origem.
 *
 * Uso (quem roda em produção é o Marcos, no PowerShell):
 *   node scripts/backup-db.js --out=C:\backups\blog            # banco DEV
 *   node scripts/backup-db.js --out=C:\backups\blog --prod     # banco PROD
 *
 * Gera <out>/blog-<dev|prod>-<AAAAMMDD-HHmm>/ com:
 *   - <coleção>.jsonl.gz: um documento por linha, em EJSON canônico (ObjectId e Date intactos);
 *   - manifest.json: data, nome do banco, coleções, contagem, índices e sha256 de cada arquivo.
 *     Nunca guarda a URI nem a senha.
 *
 * Regras (docs/OPERACAO.md, "Backup e restauração"):
 * - O backup tem dado pessoal (e-mail de assinante): a pasta de saída precisa ficar FORA do
 *   repositório, com acesso restrito. O script recusa uma pasta dentro do repositório.
 * - Só lê a origem: nenhum comando de escrita.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const mongoose = require("mongoose");

const { EJSON } = mongoose.mongo.BSON;
const REPO = path.resolve(__dirname, "..");

const stamp = (d = new Date()) => d.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");

/** true se `dir` fica dentro do repositório (onde o backup não pode ficar) */
function insideRepo(dir, repo = REPO) {
  const rel = path.relative(path.resolve(repo), path.resolve(dir));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Exporta todas as coleções de `db` (driver nativo) para `dir`. Devolve o manifest. */
async function exportDatabase(db, dir, { label = "dev", now = new Date() } = {}) {
  if (insideRepo(dir)) throw new Error("Pasta de saída dentro do repositório: o backup tem dado pessoal. Use uma pasta fora dele.");
  fs.mkdirSync(dir, { recursive: true });
  const cols = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((n) => !n.startsWith("system."))
    .sort();
  const manifest = { createdAt: now.toISOString(), label, database: db.databaseName, collections: [] };
  for (const name of cols) {
    const file = path.join(dir, `${name}.jsonl.gz`);
    const gz = zlib.createGzip();
    const out = fs.createWriteStream(file);
    gz.pipe(out);
    let count = 0;
    for await (const doc of db.collection(name).find({}, { sort: { _id: 1 } })) {
      gz.write(EJSON.stringify(doc, { relaxed: false }) + "\n");
      count++;
    }
    gz.end();
    await new Promise((ok, fail) => out.on("finish", ok).on("error", fail));
    const indexes = (await db.collection(name).indexes()).filter((i) => i.name !== "_id_");
    manifest.collections.push({ name, count, file: path.basename(file), sha256: sha256(file), indexes });
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function main() {
  const args = process.argv.slice(2);
  const PROD = args.includes("--prod");
  const outArg = (args.find((a) => a.startsWith("--out=")) || "").slice(6);
  if (!outArg) throw new Error("Informe --out=<pasta fora do repositório>");
  const uri = PROD ? process.env.MONGO_URI_PROD : process.env.MONGO_URI_DEV;
  if (!uri) throw new Error(`MONGO_URI_${PROD ? "PROD" : "DEV"} não definida`);
  const label = PROD ? "prod" : "dev";
  const dir = path.join(path.resolve(outArg), `blog-${label}-${stamp()}`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    const m = await exportDatabase(mongoose.connection.db, dir, { label });
    const total = m.collections.reduce((s, c) => s + c.count, 0);
    console.log(`Backup ${label} pronto em ${dir}`);
    console.log(`${m.collections.length} coleções, ${total} documentos:`);
    for (const c of m.collections) console.log(`  ${c.name}: ${c.count}`);
    console.log("Guarde a pasta com acesso restrito (tem e-mail de assinante). Teste a restauração: docs/OPERACAO.md.");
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

module.exports = { exportDatabase, insideRepo, stamp };
