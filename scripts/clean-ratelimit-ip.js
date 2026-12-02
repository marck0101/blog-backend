/**
 * Apaga do RateLimit as chaves antigas que ainda guardam o IP cru (LGPD, P-27 S2).
 * Chave nova: "acao:<16 hex do HMAC>". Chave antiga: "acao:<IP>" (v4, v6 ou "unknown").
 * Só mexe em contadores de limite: apagar um só libera aquele IP da janela atual.
 *
 * Uso:
 *   node scripts/clean-ratelimit-ip.js                  # simulação no banco DEV
 *   node scripts/clean-ratelimit-ip.js --prod           # simulação em produção
 *   node scripts/clean-ratelimit-ip.js --prod --apply   # apaga em produção
 *
 * Sem --apply nada é gravado, e o relatório não imprime IP (só contagens por ação).
 * As chaves antigas também expiram sozinhas: a maior janela é 60 min (esqueci a senha).
 */
require("dotenv").config();
const mongoose = require("mongoose");
const RateLimit = require("../app/models/ratelimit.model");

const HASHED = /^[a-z-]+:[a-f0-9]{16}$/;

const isRawIpKey = (key) => !HASHED.test(String(key));

async function sweep({ apply = false, log = console.log } = {}) {
  const porAcao = {};
  const ids = [];
  for await (const doc of RateLimit.find({}, { key: 1 }).lean().cursor()) {
    if (!isRawIpKey(doc.key)) continue;
    const acao = String(doc.key).split(":")[0] || "?";
    porAcao[acao] = (porAcao[acao] || 0) + 1;
    ids.push(doc._id);
  }
  for (const [acao, n] of Object.entries(porAcao)) log(`  ${acao}: ${n} chave(s) com IP cru`);
  let apagados = 0;
  if (apply && ids.length) apagados = (await RateLimit.deleteMany({ _id: { $in: ids } })).deletedCount;
  return { encontrados: ids.length, apagados, porAcao };
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const prod = args.includes("--prod");
  const uri = prod ? process.env.MONGO_URI_PROD : process.env.MONGO_URI_DEV;
  if (!uri) throw new Error(`MONGO_URI_${prod ? "PROD" : "DEV"} não definida`);
  console.log(`Banco ${prod ? "PRODUÇÃO" : "DEV"} · ${apply ? "APAGANDO" : "simulação (nada é gravado)"}\n`);
  await mongoose.connect(uri);
  const r = await sweep({ apply });
  console.log(`\nCom IP cru: ${r.encontrados} · apagados: ${r.apagados}`);
  if (!apply && r.encontrados) console.log("Rode com --apply para apagar.");
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { sweep, isRawIpKey };
