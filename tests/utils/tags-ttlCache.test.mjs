import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { normalizeTags, MAX_TAGS } = require("../../app/utils/tags");
const cache = require("../../app/utils/ttlCache");

describe("normalizeTags", () => {
  it("texto separado por vírgula vira slugs sem acento", () => {
    expect(normalizeTags("Core Web Vitals, GA4,  Análise de Dados ")).toEqual(["core-web-vitals", "ga4", "analise-de-dados"]);
  });
  it("aceita lista, remove duplicadas, vazias e valores que não são texto úteis", () => {
    expect(normalizeTags(["SEO", "seo", "", null, undefined, "!!!", "Ads"])).toEqual(["seo", "ads"]);
  });
  it("entrada ausente ou vazia dá lista vazia", () => {
    expect(normalizeTags(undefined)).toEqual([]);
    expect(normalizeTags(null)).toEqual([]);
    expect(normalizeTags("")).toEqual([]);
  });
  it(`limita a ${MAX_TAGS} tags`, () => {
    const many = Array.from({ length: 20 }, (_, i) => `tag${i}`).join(",");
    expect(normalizeTags(many)).toHaveLength(MAX_TAGS);
  });
  it("corta em 40 caracteres sem deixar hífen no fim", () => {
    const [tag] = normalizeTags(`${"a".repeat(39)} bbbb`);
    expect(tag).toBe("a".repeat(39));
    expect(normalizeTags("x".repeat(100))[0]).toHaveLength(40);
  });
});

describe("ttlCache", () => {
  afterEach(() => {
    cache.clear();
    cache.setTtl(null);
    vi.useRealTimers();
  });

  it("em teste o padrão é desligado: set não guarda nada", () => {
    cache.set("k", 1);
    expect(cache.get("k")).toBeUndefined();
  });
  it("com TTL ligado guarda e devolve; clear esvazia", () => {
    cache.setTtl(1000);
    cache.set("k", { a: 1 });
    expect(cache.get("k")).toEqual({ a: 1 });
    cache.clear();
    expect(cache.get("k")).toBeUndefined();
  });
  it("expira depois do TTL", () => {
    vi.useFakeTimers();
    cache.setTtl(1000);
    cache.set("k", "v");
    vi.advanceTimersByTime(999);
    expect(cache.get("k")).toBe("v");
    vi.advanceTimersByTime(2);
    expect(cache.get("k")).toBeUndefined();
  });
  it("TTL 0 desliga mesmo depois de ligado", () => {
    cache.setTtl(0);
    cache.set("k", 1);
    expect(cache.get("k")).toBeUndefined();
  });
  it("passa de 100 entradas descarta a mais antiga", () => {
    cache.setTtl(60_000);
    for (let i = 0; i < 101; i++) cache.set(`k${i}`, i);
    expect(cache.get("k0")).toBeUndefined();
    expect(cache.get("k1")).toBe(1);
    expect(cache.get("k100")).toBe(100);
  });
});
