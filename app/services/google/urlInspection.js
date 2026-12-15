const { googlePost, SCOPES } = require("./serviceAccount");

/**
 * API de Inspeção de URL do Search Console (somente leitura, não pede indexação):
 * POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect
 * Escopo webmasters.readonly vale (a doc aceita webmasters ou webmasters.readonly).
 * Cota por site: 2.000 consultas/dia e 600/min.
 * Propriedade padrão: sc-domain:marck0101.com.br (GSC_SITE_URL sobrepõe).
 */
const ENDPOINT = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";
const DEFAULT_SITE = "sc-domain:marck0101.com.br";
const CALL_TIMEOUT_MS = 12_000;

const siteUrlFromEnv = (env = process.env) => env.GSC_SITE_URL || DEFAULT_SITE;

/** Erro de cota (HTTP 429): o lote para limpo, sem tentar o resto */
class QuotaError extends Error {}

/** Devolve inspectionResult.indexStatusResult (ou {} se vier vazio). Erros: QuotaError em 429; os demais com .status */
async function inspectUrl(inspectionUrl, { siteUrl = siteUrlFromEnv(), timeoutMs = CALL_TIMEOUT_MS, post = googlePost } = {}) {
  try {
    const body = await post(ENDPOINT, [SCOPES.searchConsole], { inspectionUrl, siteUrl, languageCode: "pt-BR" }, { timeoutMs });
    return body?.inspectionResult?.indexStatusResult || null;
  } catch (err) {
    if (err.status === 429) throw new QuotaError(err.message || "Cota da API esgotada");
    throw err;
  }
}

module.exports = { inspectUrl, QuotaError, ENDPOINT, DEFAULT_SITE, siteUrlFromEnv };
