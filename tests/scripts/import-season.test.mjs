import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { loadSeason, draftFields } = require("../../scripts/import-season");

// P-20261128-15: atualizar rascunho de season não pode mudar status nem data.
describe("import-season", () => {
  it("rascunho novo entra sem data; no --update a data salva fica como está", () => {
    const data = { slug: "x", title: "X" };
    expect(draftFields(data, null)).toMatchObject({ status: "draft", published: false, plannedAt: null });
    const update = draftFields(data, { _id: "1", status: "draft" });
    expect(update).toMatchObject({ status: "draft", published: false });
    expect(update).not.toHaveProperty("plannedAt");
  });

  it("a season midia-paga-na-pratica carrega com FAQ, tags e resposta direta em todos os episódios", () => {
    const posts = loadSeason(path.resolve("content/midia-paga-na-pratica"));
    expect(posts.length).toBeGreaterThan(10);
    for (const p of posts) {
      expect(p.faq, p.slug).toHaveLength(4);
      expect(p.directAnswer, p.slug).toBeTruthy();
      expect(p.tags?.length, p.slug).toBeGreaterThan(0);
    }
  });
});
