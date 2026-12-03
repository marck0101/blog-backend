const crypto = require("crypto");

// IP vira HMAC curto: dá para comparar com um IP conhecido, não para ler o IP.
// Chave: JWT_SECRET (já existe na Vercel). O texto fixo "audit" só vale em dev/teste sem
// a variável (em produção o login já exige JWT_SECRET). Ver docs/OPERACAO.md, "IP no banco".
function hashIp(ip) {
  const key = process.env.JWT_SECRET || "audit";
  return crypto.createHmac("sha256", key).update(String(ip)).digest("hex").slice(0, 16);
}

module.exports = { hashIp };
