const crypto = require("crypto");
const fs = require("fs");

/**
 * Autenticação de conta de serviço do Google (OAuth 2.0 JWT bearer) com
 * node:crypto + fetch, sem SDK (o `googleapis` pesa dezenas de MB e a função
 * da Vercel tem limite de tamanho). Só escopos de LEITURA.
 *
 * Credencial: GOOGLE_SERVICE_ACCOUNT_JSON (conteúdo do JSON da chave). Local,
 * GOOGLE_SERVICE_ACCOUNT_FILE (caminho do arquivo) também vale.
 */
const SCOPES = {
  searchConsole: "https://www.googleapis.com/auth/webmasters.readonly",
  analytics: "https://www.googleapis.com/auth/analytics.readonly",
};

const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const TIMEOUT_MS = 20_000;

class GoogleConfigError extends Error {}

/** Há credencial configurada? (não valida o conteúdo) */
function hasCredential(env = process.env) {
  return Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON || env.GOOGLE_SERVICE_ACCOUNT_FILE);
}

function loadServiceAccount(env = process.env) {
  let raw = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw && env.GOOGLE_SERVICE_ACCOUNT_FILE) {
    if (!fs.existsSync(env.GOOGLE_SERVICE_ACCOUNT_FILE)) {
      throw new GoogleConfigError("Arquivo da conta de serviço não encontrado");
    }
    raw = fs.readFileSync(env.GOOGLE_SERVICE_ACCOUNT_FILE, "utf-8");
  }
  if (!raw) throw new GoogleConfigError("Credencial do Google não configurada");
  let key;
  try {
    key = JSON.parse(raw);
  } catch {
    throw new GoogleConfigError("Credencial do Google não é um JSON válido");
  }
  if (!key.client_email || !key.private_key) {
    throw new GoogleConfigError("JSON da conta de serviço sem client_email/private_key");
  }
  return key;
}

const base64url = (input) => Buffer.from(input).toString("base64url");

/** JWT assinado (RS256) que a conta de serviço troca por um access token */
function buildAssertion(key, scopes, nowSeconds) {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: key.client_email,
      scope: scopes.join(" "),
      aud: key.token_uri || DEFAULT_TOKEN_URI,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    })
  );
  const signature = crypto.createSign("RSA-SHA256").update(`${header}.${claims}`).sign(key.private_key);
  return `${header}.${claims}.${base64url(signature)}`;
}

const tokenCache = new Map();

async function getAccessToken(scopes) {
  const cacheKey = scopes.join(" ");
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const key = loadServiceAccount();
  const assertion = buildAssertion(key, scopes, Math.floor(Date.now() / 1000));
  const res = await fetch(key.token_uri || DEFAULT_TOKEN_URI, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`Falha ao autenticar a conta de serviço: ${body.error_description || `HTTP ${res.status}`}`);
  }
  tokenCache.set(cacheKey, { token: body.access_token, expiresAt: Date.now() + (body.expires_in || 3600) * 1000 });
  return body.access_token;
}

/**
 * POST JSON autenticado numa API do Google, com mensagem de erro legível.
 * O erro carrega `status` (HTTP) para quem precisa tratar 403/429 de forma própria.
 * `timeoutMs` opcional encurta a espera (padrão 20 s).
 */
async function googlePost(url, scopes, payload, { timeoutMs = TIMEOUT_MS } = {}) {
  const token = await getAccessToken(scopes);
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error?.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

function clearTokenCache() {
  tokenCache.clear();
}

module.exports = { SCOPES, GoogleConfigError, hasCredential, loadServiceAccount, buildAssertion, getAccessToken, googlePost, clearTokenCache };
