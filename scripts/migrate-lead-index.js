/**
 * R-LEAD-02: troca o índice único do material (coleção leads) pelo parcial.
 * Antes (PR #117): leadSource_1_email_1, único para todo documento. Depois:
 * lead_material_email_unico, único só para kind "material". O pedido do
 * pré-diagnóstico pode não ter e-mail (contato por WhatsApp) e pode se repetir:
 * com o índice antigo, o segundo pedido por WhatsApp daria erro 500.
 *
 *   node scripts/migrate-lead-index.js            → mostra o que faria (dry run)
 *   node scripts/migrate-lead-index.js --apply    → troca o índice
 *
 * Usa MONGO_URI_PROD com NODE_ENV=production, senão MONGO_URI_DEV.
 *
 * Só é preciso se o PR #117 (kit) foi para produção antes deste. Se os dois
 * subirem juntos, o índice antigo nunca existe e o script diz "nada a fazer".
 * Ordem segura: cria o novo e só depois apaga o antigo (o kit nunca fica sem
 * trava de unicidade). Não apaga nenhum documento. Rodar de novo não muda nada.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const Lead = require("../app/models/lead.model");

const { MATERIAL_INDEX } = Lead;
const KEY = JSON.stringify({ leadSource: 1, email: 1 });

/** Índices únicos de { leadSource, email } que não são o novo (os que a troca apaga) */
const oldIndexes = (indexes) => indexes.filter((i) => i.name !== MATERIAL_INDEX && i.unique && JSON.stringify(i.key) === KEY);

async function main(args = process.argv.slice(2), { log = console.log } = {}) {
  const apply = args.includes("--apply");
  const connected = mongoose.connection.readyState === 1;
  if (!connected) {
    const uri = process.env.NODE_ENV === "production" ? process.env.MONGO_URI_PROD : process.env.MONGO_URI_DEV;
    if (!uri) throw new Error("Defina MONGO_URI_PROD (NODE_ENV=production) ou MONGO_URI_DEV no .env");
    await mongoose.connect(uri);
    log(`Banco: ${process.env.NODE_ENV === "production" ? "PRODUÇÃO" : "local"} | ${apply ? "APLICANDO" : "dry run"}`);
  }

  try {
    const collection = Lead.collection;
    const exists = (await mongoose.connection.db.listCollections({ name: collection.collectionName }).toArray()).length > 0;
    const indexes = exists ? await collection.indexes() : [];
    const hasNew = indexes.some((i) => i.name === MATERIAL_INDEX);
    const old = oldIndexes(indexes);
    const result = { created: false, dropped: [] };

    log(`Índices de leadSource + email hoje: ${indexes.filter((i) => JSON.stringify(i.key) === KEY).map((i) => i.name).join(", ") || "nenhum"}`);

    if (old.length === 0) {
      log("Nada a fazer: o índice antigo não existe.");
      return result;
    }
    const steps = [...(hasNew ? [] : [`criar ${MATERIAL_INDEX}`]), ...old.map((i) => `apagar ${i.name}`)];
    if (!apply) {
      log(`Com --apply: ${steps.join(", depois ")}.`);
      return result;
    }

    if (!hasNew) {
      await collection.createIndex(
        { leadSource: 1, email: 1 },
        { unique: true, name: MATERIAL_INDEX, partialFilterExpression: { kind: "material" } }
      );
      result.created = true;
      log(`Criado: ${MATERIAL_INDEX}`);
    }
    for (const i of old) {
      await collection.dropIndex(i.name);
      result.dropped.push(i.name);
      log(`Apagado: ${i.name}`);
    }
    return result;
  } finally {
    if (!connected) await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { oldIndexes, main };
