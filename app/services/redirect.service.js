const crypto = require("crypto");
const { isBot } = require("../utils/userAgent");

/**
 * Redirecionador de cliques do prospect0101: https://marck0101.com.br/r/<token>.
 *
 * Contrato (igual ao prospect0101, packages/integrations/src/redirect/token.ts; mudou aqui, mude lá):
 *   payload = JSON { v:1, i:<id do link>, d:<destino com UTM>, e?:<empresaId>, c?:<cardId>, k:<canal>, m:<campanha>, t:<unix s> }
 *   p       = base64url(payload em UTF-8)
 *   s       = base64url(HMAC-SHA256(REDIRECT_SECRET, "r1." + p)), primeiros 22 caracteres
 *   token   = p + "." + s
 *
 * Sem estado: o destino vem assinado no próprio token, então este backend não precisa do banco local
 * do prospect0101. Sem a assinatura certa nada é registrado e ninguém é mandado para fora.
 */

const SIG_LEN = 22;
const TOKEN_RE = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

const secret = () => process.env.REDIRECT_SECRET || "";

function signature(key, p) {
  return crypto.createHmac("sha256", key).update(`r1.${p}`).digest("base64url").slice(0, SIG_LEN);
}

/** Token assinado (quem gera é o prospect0101; aqui serve aos testes). */
function signToken(payload, key = secret()) {
  const clean = Object.fromEntries(
    Object.entries({ v: 1, ...payload }).filter(([, v]) => v !== undefined && v !== "")
  );
  const p = Buffer.from(JSON.stringify(clean), "utf8").toString("base64url");
  return `${p}.${signature(key, p)}`;
}

/** Payload do token, ou null: assinatura errada, formato inválido, destino que não é http(s), sem segredo. */
function verifyToken(token, key = secret()) {
  if (!key || typeof token !== "string" || token.length > 4000) return null;
  const m = TOKEN_RE.exec(token);
  if (!m || m[2].length !== SIG_LEN) return null;
  const expected = signature(key, m[1]);
  if (!crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    if (data?.v !== 1 || typeof data.d !== "string" || !/^https?:\/\//i.test(data.d)) return null;
    if (typeof data.i !== "string" || typeof data.k !== "string" || typeof data.m !== "string") return null;
    return data;
  } catch {
    return null;
  }
}

/** Só estes destinos (sem isso o /r vira redirecionador aberto). Mesma lista no prospect0101. */
const ALLOWED_HOSTS = [
  /(^|\.)marck0101\.com\.br$/i,
  /^wa\.me$/i,
  /^api\.whatsapp\.com$/i,
  /^calendar\.google\.com$/i,
  /^calendar\.app\.google$/i,
];

function isAllowedDestination(url) {
  try {
    const u = new URL(url);
    return (
      (u.protocol === "https:" || u.protocol === "http:") &&
      !u.username &&
      !u.password &&
      ALLOWED_HOSTS.some((re) => re.test(u.hostname))
    );
  } catch {
    return false;
  }
}

// Pré-visualização de link (WhatsApp, Facebook, Skype...) abre o link sem ninguém clicar
const PREVIEW_UA = /whatsapp|facebookexternalhit|skypeuripreview|googleimageproxy|embedly|iframely|vkshare/i;

const isAutomatedClick = (userAgent) => isBot(userAgent) || PREVIEW_UA.test(userAgent || "");

/**
 * User agent grosso (LGPD): só a família do navegador e o tipo de aparelho. A string completa
 * (versões, sistema) não é guardada.
 */
function coarseUserAgent(userAgent = "") {
  const ua = String(userAgent);
  if (!ua) return { browser: "", device: "" };
  const browser = /edg\//i.test(ua)
    ? "edge"
    : /opr\/|opera/i.test(ua)
      ? "opera"
      : /samsungbrowser/i.test(ua)
        ? "samsung"
        : /firefox|fxios/i.test(ua)
          ? "firefox"
          : /chrome|crios/i.test(ua)
            ? "chrome"
            : /safari/i.test(ua)
              ? "safari"
              : "outro";
  const device = /ipad|tablet/i.test(ua) ? "tablet" : /mobi|iphone|android/i.test(ua) ? "celular" : "computador";
  return { browser, device };
}

module.exports = {
  signToken,
  verifyToken,
  isAllowedDestination,
  isAutomatedClick,
  coarseUserAgent,
  ALLOWED_HOSTS,
};
