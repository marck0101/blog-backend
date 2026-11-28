import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { slugFromTitle, linkedinArticleUrl } = require("../../app/utils/slug");
const { readingMinutes } = require("../../app/utils/readingTime");
const { audienceLabel, campaignStatusKey } = require("../../app/utils/campaignRules");

const load = (name) => JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), "utf8"));
const slugCases = load("slug-cases.json");
const regrasCases = load("regras-cases.json");

// DUP-05: o back calcula e devolve; o front guarda uma cópia só para o que precisa
// antes de salvar (prévia do slug e do link do LinkedIn) e como reserva durante o deploy.
// Estes arquivos são IDÊNTICOS em src/utils/contracts/ do blog-front (mesmo hash). Mudou um
// caso: copie o arquivo para o outro repositório e atualize os dois hashes.
// (O hash é do JSON normalizado: não muda com CRLF/LF do Git no Windows.)
export const SLUG_CASES_HASH = "205d208e2e8971c8bdb2ea16f7ade2c53ee86f729e01b2a70f5e24c1d0919554";
export const REGRAS_CASES_HASH = "a25c46d65c0ae7b2dff5131bfc4c36107f50deda3fd264e09dd47f18048d7219";
const hashOf = (obj) => createHash("sha256").update(JSON.stringify(obj)).digest("hex");

describe("contrato front × back (DUP-05)", () => {
  it("slug: cada título gera o slug gravado no arquivo", () => {
    for (const { title, slug } of slugCases.slug) expect(slugFromTitle(title), JSON.stringify(title)).toBe(slug);
  });

  it("link do LinkedIn: cada slug gera a URL com UTM gravada no arquivo", () => {
    for (const { slug, url } of slugCases.linkedinUrl) expect(linkedinArticleUrl(slug), slug).toBe(url);
  });

  it("tempo de leitura: cada HTML gera os minutos gravados no arquivo", () => {
    for (const { html, minutes } of regrasCases.readingMinutes) expect(readingMinutes(html), html.slice(0, 30)).toBe(minutes);
  });

  it("situação do envio: cada caso gera a chave gravada no arquivo", () => {
    for (const { status, stats, key } of regrasCases.statusKey) {
      expect(campaignStatusKey(status, stats), `${status} ${JSON.stringify(stats)}`).toBe(key);
    }
  });

  it("rótulo do público: cada caso gera o texto gravado no arquivo", () => {
    for (const { audience, label } of regrasCases.audienceLabel) expect(audienceLabel(audience), JSON.stringify(audience)).toBe(label);
  });

  it("hash dos arquivos de casos bate com o pinado (o front tem o mesmo)", () => {
    expect(hashOf(slugCases)).toBe(SLUG_CASES_HASH);
    expect(hashOf(regrasCases)).toBe(REGRAS_CASES_HASH);
  });
});
