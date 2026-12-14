const RateLimit = require("../models/ratelimit.model");
const { clientIp } = require("../utils/sanitize");
const { hashIp } = require("../utils/ipHash");
const { errorBody } = require("../utils/http");

// LGPD (P-27 S2): o IP nunca é gravado; a chave leva só o HMAC curto dele.
// O documento some sozinho no fim da janela (TTL em expiresAt).
const keyFor = (action, req) => `${action}:${hashIp(clientIp(req))}`;

// Limite por conta (não por IP): trocar de IP não zera. O id também vira HMAC
// curto, no mesmo formato "acao:<16 hex>" (scripts/clean-ratelimit-ip.js não confunde com IP cru).
const keyForAccount = (action, accountId) => `${action}:${hashIp(`conta:${accountId}`)}`;

// Bloqueado? Devolve os segundos até liberar, ou 0.
async function blockedFor(action, req, max) {
  const doc = await RateLimit.findOne({ key: keyFor(action, req) }).lean();
  if (!doc || doc.count < max) return 0;
  return Math.max(1, Math.ceil((new Date(doc.expiresAt) - Date.now()) / 1000));
}

// Soma uma tentativa; a janela conta a partir da primeira. Mesma operação
// atômica do consume (o upsert antigo em duas etapas podia voltar o contador a 1
// quando dois pedidos criavam a chave ao mesmo tempo).
async function hit(action, req, windowMinutes) {
  await consumeKey(keyFor(action, req), Infinity, windowMinutes);
}

async function reset(action, req) {
  await RateLimit.deleteOne({ key: keyFor(action, req) });
}

/**
 * Conta a tentativa e decide se ela passa numa operação só no banco.
 * blockedFor + hit deixam uma brecha: N pedidos simultâneos leem o contador
 * antes de qualquer um somar e passam todos (rajada contra o login ou o 2FA).
 * Aqui cada pedido soma primeiro e só passa quem ficou dentro do limite.
 * Devolve 0 (passa) ou os segundos até liberar.
 */
async function consumeKey(key, max, windowMinutes) {
  const now = new Date();
  const active = { $gt: ["$expiresAt", now] };
  // Uma atualização só (pipeline): janela ativa soma 1; sem janela (ou vencida)
  // começa outra com esta tentativa. Sem documento, o upsert cria.
  const update = [
    {
      $set: {
        count: { $cond: [active, { $add: ["$count", 1] }, 1] },
        expiresAt: { $cond: [active, "$expiresAt", new Date(now.getTime() + windowMinutes * 60 * 1000)] },
      },
    },
  ];
  const run = () => RateLimit.collection.findOneAndUpdate({ key }, update, { upsert: true, returnDocument: "after" });
  let doc;
  try {
    doc = await run();
  } catch (err) {
    // Dois upserts simultâneos da mesma chave nova: o perdedor repete e soma na que venceu
    if (err.code !== 11000) throw err;
    doc = await run();
  }
  if (!doc || doc.count <= max) return 0;
  return Math.max(1, Math.ceil((new Date(doc.expiresAt) - Date.now()) / 1000));
}

const consume = (action, req, max, windowMinutes) => consumeKey(keyFor(action, req), max, windowMinutes);
const consumeAccount = (action, accountId, max, windowMinutes) =>
  consumeKey(keyForAccount(action, accountId), max, windowMinutes);
const resetAccount = (action, accountId) => RateLimit.deleteOne({ key: keyForAccount(action, accountId) });

function tooMany(res, seconds) {
  res.set("Retry-After", String(seconds));
  return res.status(429).json(errorBody(`Muitas tentativas. Tente novamente em ${Math.ceil(seconds / 60)} minuto(s).`));
}

module.exports = { blockedFor, hit, reset, tooMany, keyFor, keyForAccount, consume, consumeAccount, resetAccount };
