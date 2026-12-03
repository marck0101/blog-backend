/**
 * R-LIST-01: troca o índice único do nome dos públicos (audiencelists) para não
 * diferenciar acentos. Antes: name_1 com collation strength 2 (ignorava só
 * maiúsculas: "Sao Paulo" e "São Paulo" passavam como nomes diferentes). Depois:
 * name_unico_sem_acento com strength 1 (ignora maiúsculas e acentos).
 *
 *   node scripts/migrate-audience-name-index.js            → mostra o que faria (dry run)
 *   node scripts/migrate-audience-name-index.js --apply    → troca o índice
 *
 * Usa MONGO_URI_PROD com NODE_ENV=production, senão MONGO_URI_DEV.
 *
 * Ordem segura: primeiro cria o índice novo, depois apaga o antigo. O nome nunca
 * fica sem trava de unicidade. Se dois públicos (incluindo os da lixeira) tiverem
 * nomes que só diferem em acento ou maiúscula, o --apply recusa e lista os grupos:
 * renomeie um deles no painel e rode de novo. Rodar de novo depois de pronto não
 * muda nada.
 *
 * Depois do deploy do código novo, o próprio app pode já ter criado o índice novo
 * (se não houver colisão); o script então só apaga o antigo.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const AudienceList = require("../app/models/audienceList.model");

const { NAME_COLLATION, NAME_INDEX } = AudienceList;

/**
 * Chave de comparação próxima do strength 1 do ICU para português: sem acento,
 * sem maiúscula e com os espaços das pontas removidos. Serve para listar os grupos;
 * quem decide de verdade é o MongoDB ao criar o índice.
 */
const nameKey = (name) =>
  String(name ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .trim();

/** Grupos de públicos cujos nomes colidiriam no índice novo: [[{ _id, name, deletedAt }, ...], ...] */
function findCollisions(lists) {
  const groups = new Map();
  for (const list of lists) {
    const key = nameKey(list.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(list);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** Índices únicos de { name: 1 } que não são o novo (os que a troca apaga) */
const oldNameIndexes = (indexes) =>
  indexes.filter((i) => i.name !== NAME_INDEX && i.unique && JSON.stringify(i.key) === JSON.stringify({ name: 1 }));

const describeIndex = (i) => `${i.name} (strength ${i.collation?.strength ?? "sem collation"})`;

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
    const collection = AudienceList.collection;
    const exists = (await mongoose.connection.db.listCollections({ name: collection.collectionName }).toArray()).length > 0;
    const indexes = exists ? await collection.indexes() : [];
    const hasNew = indexes.some((i) => i.name === NAME_INDEX);
    const old = oldNameIndexes(indexes);

    log(`Índices do nome hoje: ${indexes.filter((i) => i.key?.name).map(describeIndex).join(", ") || "nenhum"}`);

    const lists = exists ? await AudienceList.find({}, "name deletedAt").lean() : [];
    const collisions = findCollisions(lists);
    log(`${lists.length} público(s), ${collisions.length} grupo(s) de nomes que colidem sem acento/maiúscula`);
    for (const group of collisions) {
      log(`  - ${group.map((l) => `"${l.name}"${l.deletedAt ? " (na lixeira)" : ""} [${l._id}]`).join(" × ")}`);
    }

    const result = { lists: lists.length, collisions, created: false, dropped: [] };

    if (hasNew && old.length === 0) {
      log("Nada a fazer: o índice novo já existe e o antigo já saiu.");
      return result;
    }
    if (collisions.length && !hasNew) {
      log("Recusado: renomeie um público de cada grupo acima (no painel) e rode de novo.");
      result.refused = true;
      return result;
    }

    const steps = [
      ...(hasNew ? [] : [`criar ${NAME_INDEX} (strength ${NAME_COLLATION.strength})`]),
      ...old.map((i) => `apagar ${describeIndex(i)}`),
    ];
    if (!apply) {
      log(`Com --apply: ${steps.join(", depois ")}.`);
      return result;
    }

    if (!hasNew) {
      await collection.createIndex({ name: 1 }, { unique: true, name: NAME_INDEX, collation: NAME_COLLATION });
      result.created = true;
      log(`Criado: ${NAME_INDEX}`);
    }
    for (const i of old) {
      await collection.dropIndex(i.name);
      result.dropped.push(i.name);
      log(`Apagado: ${i.name}`);
    }
    log(`Índices do nome agora: ${(await collection.indexes()).filter((i) => i.key?.name).map(describeIndex).join(", ")}`);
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

module.exports = { nameKey, findCollisions, oldNameIndexes, main };
