import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { str, escapeRegex, clientIp, isMeaningfulSearch } = require("../../app/utils/sanitize");

describe("str: só texto vindo de fora", () => {
  it("apara espaços de strings", () => {
    expect(str("  oi  ")).toBe("oi");
  });

  it("operador do MongoDB, array, número e ausência viram string vazia", () => {
    expect(str({ $ne: null })).toBe("");
    expect(str(["a", "b"])).toBe("");
    expect(str(42)).toBe("");
    expect(str(undefined)).toBe("");
    expect(str(null)).toBe("");
  });
});

describe("escapeRegex: busca literal", () => {
  it("escapa todos os metacaracteres", () => {
    expect(escapeRegex("c++")).toBe("c\\+\\+");
    expect(escapeRegex("(a+)+$")).toBe("\\(a\\+\\)\\+\\$");
    expect(escapeRegex(".*?^{}[]|\\")).toBe("\\.\\*\\?\\^\\{\\}\\[\\]\\|\\\\");
  });

  it("o resultado casa só o texto literal", () => {
    const re = new RegExp(escapeRegex("a.b"));
    expect(re.test("a.b")).toBe(true);
    expect(re.test("axb")).toBe(false);
  });
});

describe("clientIp", () => {
  it("prefere x-real-ip", () => {
    expect(clientIp({ headers: { "x-real-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }, ip: "3.3.3.3" })).toBe("1.1.1.1");
  });

  it("usa o primeiro IP de x-forwarded-for, sem espaços", () => {
    expect(clientIp({ headers: { "x-forwarded-for": " 2.2.2.2 , 9.9.9.9" }, ip: "3.3.3.3" })).toBe("2.2.2.2");
  });

  it("cai para req.ip e, sem nada, para 'desconhecido'", () => {
    expect(clientIp({ headers: {}, ip: "3.3.3.3" })).toBe("3.3.3.3");
    expect(clientIp({ headers: {} })).toBe("desconhecido");
  });
});

describe("isMeaningfulSearch", () => {
  it("aceita texto de gente, com acento e pontuação comum", () => {
    expect(isMeaningfulSearch("segurança")).toBe(true);
    expect(isMeaningfulSearch("c++")).toBe(true);
    expect(isMeaningfulSearch("  GA4: o que é?  ")).toBe(true);
  });

  it("recusa sondagens de ReDoS e símbolos sem letra", () => {
    expect(isMeaningfulSearch("(a+)+$")).toBe(false);
    expect(isMeaningfulSearch("(.*){1,30}")).toBe(false);
    expect(isMeaningfulSearch("--")).toBe(false);
  });

  it("limites de tamanho: 2 a 80 caracteres após aparar", () => {
    expect(isMeaningfulSearch("a")).toBe(false);
    expect(isMeaningfulSearch(" ab ")).toBe(true);
    expect(isMeaningfulSearch("a".repeat(80))).toBe(true);
    expect(isMeaningfulSearch("a".repeat(81))).toBe(false);
  });

  it("não string: false", () => {
    expect(isMeaningfulSearch(undefined)).toBe(false);
    expect(isMeaningfulSearch({ $regex: "x" })).toBe(false);
  });
});
