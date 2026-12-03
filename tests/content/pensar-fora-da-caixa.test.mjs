import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Post-piloto do laboratório (rascunho): formato, regras editoriais e marcação de
// caminhos/enquete. Não depende do sanitizador dos PRs #55/#56.
const dir = path.resolve(import.meta.dirname, "../../content/pensar-fora-da-caixa-testar-documentar-medir");
const meta = JSON.parse(fs.readFileSync(path.join(dir, "post.json"), "utf8"));
const html = fs.readFileSync(path.join(dir, meta.file), "utf8");
const text = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ");

describe("post piloto: pensar fora da caixa", () => {
  it("metadados dentro dos limites", () => {
    expect(meta.title.length).toBeLessThanOrEqual(60);
    expect(meta.excerpt.length).toBeLessThanOrEqual(160);
    expect(meta.directAnswer.length).toBeLessThanOrEqual(400);
    expect(meta.faq).toHaveLength(4);
    expect(meta.slug).toMatch(/^[a-z0-9-]+$/);
    expect(meta.plannedAt).toBeNull();
  });

  it("segue o padrão ABNT adaptado: seções numeradas em caixa alta e referências", () => {
    const h2 = [...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1]);
    expect(h2[0]).toBe("1 INTRODUÇÃO");
    expect(h2).toContain("6 CONCLUSÃO");
    expect(h2).toContain("REFERÊNCIAS");
    for (const t of h2) expect(t).toBe(t.toUpperCase());
    expect(html).toMatch(/Acesso em: \d{2} nov\. 2026/);
    expect(html).not.toMatch(/2026\. 2026\./);
  });

  it("regras editoriais: sem porte, sem R$ e sem aviso interno além da nota de rascunho", () => {
    expect(text).not.toMatch(/\b(PMEs?|pequen[oa]s?|grandes?)\b/i);
    expect(text).not.toMatch(/R\$/);
    expect(html).not.toMatch(/A COMPLETAR|\[PRINT\]|CONFERIR|TODO|BRAND\.md/);
    expect(html.match(/RASCUNHO, apagar antes de publicar/g)).toHaveLength(1);
  });

  it("tem uma enquete e um bloco de escolha com destinos que existem", () => {
    expect(html.match(/<div data-poll="[a-z0-9-]{3,60}"><\/div>/g)).toHaveLength(1);
    const choice = html.match(/<div data-path-choice="([a-z0-9-]+)" data-path-step="1">[\s\S]*?<\/div>/);
    expect(choice).not.toBeNull();
    const targets = [...choice[0].matchAll(/href="#([a-z0-9-]+)"/g)].map((m) => m[1]);
    expect(targets).toHaveLength(2);
    const ids = [...html.matchAll(/<section id="([a-z0-9-]{1,40})" data-path="([a-z0-9-]+)"/g)];
    for (const t of targets) expect(ids.map((m) => m[1])).toContain(t);
    expect(ids.map((m) => m[1])).toContain("final");
    for (const m of ids) expect(m[2]).toBe(choice[1]);
  });

  it("figuras marcadas de 1 a 5, sem imagem nem URL inventada", () => {
    const figs = [...html.matchAll(/<!-- FIGURA (\d+):/g)].map((m) => Number(m[1]));
    expect(figs).toEqual([1, 2, 3, 4, 5]);
    expect(html).not.toMatch(/<img/);
  });

  it("o FAQ do JSON é o mesmo do texto", () => {
    for (const f of meta.faq) {
      expect(html).toContain(`<h3>${f.question}</h3>`);
      expect(html).toContain(f.answer);
    }
  });
});
