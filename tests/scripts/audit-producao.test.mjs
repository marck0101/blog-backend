import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { avaliar, idDoAviso } from "../../scripts/audit-producao.mjs";

// 23/12/2026: avisos novos do domutils (via sanitize-html -> htmlparser2 10) derrubaram a CI.
// O verificador aceita só a lista de config/audit-aceitos.json, com motivo e data para rever.
const CONFIG = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "config", "audit-aceitos.json"), "utf8"));
const aviso = (id, severity) => ({ source: 1, name: "x", title: `t ${id}`, url: `https://github.com/advisories/${id}`, severity });
const relatorio = (vulnerabilities) => ({ vulnerabilities });

const DOMUTILS = relatorio({
  domutils: {
    severity: "high",
    via: [aviso("GHSA-42h4-gpjh-8xhf", "high"), aviso("GHSA-qx47-vpjg-465w", "moderate"), aviso("GHSA-67qx-9g9r-35qr", "high")],
  },
  htmlparser2: { severity: "high", via: ["domutils"] },
  "sanitize-html": { severity: "high", via: ["htmlparser2"] },
});

describe("audit de produção com avisos aceitos", () => {
  it("extrai o GHSA da URL", () => {
    expect(idDoAviso("https://github.com/advisories/GHSA-42h4-gpjh-8xhf")).toBe("GHSA-42h4-gpjh-8xhf");
  });

  it("os avisos do domutils na lista não bloqueiam até a data de rever", () => {
    const r = avaliar(DOMUTILS, CONFIG, "2026-12-23");
    expect(r.bloqueiam).toEqual([]);
    expect(r.aceitosUsados).toContain("domutils:GHSA-42h4-gpjh-8xhf");
  });

  it("depois da data de rever, o mesmo aviso volta a bloquear", () => {
    const r = avaliar(DOMUTILS, CONFIG, "2027-02-01");
    expect(r.bloqueiam.map((b) => b.id)).toContain("GHSA-42h4-gpjh-8xhf");
    expect(r.bloqueiam[0].motivo).toMatch(/venceu/);
  });

  it("aviso alto novo, fora da lista, bloqueia", () => {
    const r = avaliar(relatorio({ express: { severity: "high", via: [aviso("GHSA-novo-0000-0000", "high")] } }), CONFIG, "2026-12-23");
    expect(r.bloqueiam).toMatchObject([{ pacote: "express", id: "GHSA-novo-0000-0000" }]);
  });

  it("aviso novo no mesmo pacote aceito também bloqueia (a lista é por GHSA)", () => {
    const rel = relatorio({ domutils: { severity: "high", via: [aviso("GHSA-42h4-gpjh-8xhf", "high"), aviso("GHSA-outro-1111-1111", "moderate")] } });
    expect(avaliar(rel, CONFIG, "2026-12-23").bloqueiam.map((b) => b.id)).toEqual(["GHSA-outro-1111-1111"]);
  });

  it("aviso moderado em pacote sem aviso grave não bloqueia (igual ao --audit-level=high)", () => {
    const r = avaliar(relatorio({ deepmerge: { severity: "moderate", via: [aviso("GHSA-mod-2222-2222", "moderate")] } }), CONFIG, "2026-12-23");
    expect(r.bloqueiam).toEqual([]);
  });

  it("aceite sem motivo ou sem data é recusado", () => {
    expect(() => avaliar(DOMUTILS, { aceitos: [{ pacote: "domutils", avisos: [] }] })).toThrow(/obrigatórios/);
  });

  it("relatório sem vulnerabilidades passa e aponta o que sobrou na lista", () => {
    const r = avaliar(relatorio({}), CONFIG, "2026-12-23");
    expect(r.bloqueiam).toEqual([]);
    expect(r.sobrando.length).toBe(6);
  });
});
