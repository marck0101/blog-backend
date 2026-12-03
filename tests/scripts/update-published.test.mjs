import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPost, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { loadPublished, diff, processItems, main, HELP } = require("../../scripts/update-published");

const dirs = [];
function folder(meta, html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pub-"));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, "post.json"), JSON.stringify(meta));
  if (html !== undefined) fs.writeFileSync(path.join(dir, "content.html"), html);
  return dir;
}
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe("update-published: leitura das pastas", () => {
  it("ignora pasta que não é de post publicado (rascunho, sem status)", () => {
    expect(loadPublished(folder({ slug: "x", title: "Rascunho" }, "<p>texto</p>"))).toBeNull();
  });

  it("leva só conteúdo limpo e campos de SEO; título, resumo e datas nunca", () => {
    const { slug, set } = loadPublished(
      folder(
        { slug: "post-a", status: "published", title: "Novo título", excerpt: "x", plannedAt: "2026-01-01", cluster: "dashboards-e-bi", tags: ["Core Web Vitals"] },
        '<p>Oi <a href="/blog/b" onclick="x()">b</a></p><script>alert(1)</script>'
      )
    );
    expect(slug).toBe("post-a");
    expect(Object.keys(set).sort()).toEqual(["cluster", "content", "isPillar", "tags"]);
    expect(set.tags).toEqual(["core-web-vitals"]);
    expect(set.content).not.toMatch(/script|onclick/);
    expect(set.content).toContain('href="/blog/b"');
  });

  it("recusa conteúdo com trecho a completar ou nota de rascunho", () => {
    const meta = { slug: "p", status: "published" };
    expect(() => loadPublished(folder(meta, "<p>[A COMPLETAR: ferramenta]</p>"))).toThrow(/proibido/);
    expect(() => loadPublished(folder(meta, "<p>[RASCUNHO — nota]</p>"))).toThrow(/proibido/);
  });

  it("recusa tema inexistente", () => {
    expect(() => loadPublished(folder({ slug: "p", status: "published", cluster: "nao-existe" }))).toThrow(/não existe/);
  });
});

describe("update-published: o que muda", () => {
  it("só lista campos diferentes, com resumo de conteúdo e links", () => {
    const post = { content: "<p>a</p>", cluster: "dashboards-e-bi", tags: ["a"], faq: [] };
    const { changes, lines } = diff(post, { content: '<p>a <a href="/x">x</a></p>', cluster: "dashboards-e-bi", tags: ["a", "b"] });
    expect(Object.keys(changes)).toEqual(["content", "tags"]);
    expect(lines[0]).toMatch(/links 0 → 1/);
  });

  it("nada diferente: nada a fazer", () => {
    expect(diff({ cluster: null, tags: [] }, { cluster: null, tags: [] }).lines).toEqual([]);
  });
});

describe("update-published: data de conteúdo (contentUpdatedAt)", () => {
  const before = new Date("2026-05-01T12:00:00Z");
  const now = new Date("2026-12-02T15:00:00Z");

  async function seed() {
    const post = await createPost({ title: "Post A", status: "published", publishedAt: before, contentUpdatedAt: before, content: "<p>texto antigo do post</p>" });
    const { slug } = post;
    const dir = folder({ slug, status: "published" }, "<p>texto novo do post</p>");
    return { id: post._id, items: [loadPublished(dir)] };
  }

  it("sem a opção: grava o conteúdo e NÃO muda contentUpdatedAt", async () => {
    const { id, items } = await seed();
    const summary = await processItems(items, { apply: true, now });
    expect(summary.updated).toBe(1);
    const saved = await models.BlogPost.findById(id).lean();
    expect(saved.content).toContain("texto novo");
    expect(saved.contentUpdatedAt).toEqual(before);
  });

  it("com a opção: grava o conteúdo e contentUpdatedAt = agora", async () => {
    const { id, items } = await seed();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await processItems(items, { apply: true, advanceContentDate: true, now });
    const saved = await models.BlogPost.findById(id).lean();
    expect(saved.content).toContain("texto novo");
    expect(saved.contentUpdatedAt).toEqual(now);
    expect(log.mock.calls.flat().join(" ")).toContain("texto mudou");
  });

  it("simulação com a opção não grava nada", async () => {
    const { id, items } = await seed();
    await processItems(items, { apply: false, advanceContentDate: true, now });
    const saved = await models.BlogPost.findById(id).lean();
    expect(saved.content).toContain("texto antigo");
    expect(saved.contentUpdatedAt).toEqual(before);
  });

  it("com a opção, mudança só de tags/tema/metadados não avança a data", async () => {
    const post = await createPost({ title: "Post C", status: "published", publishedAt: before, contentUpdatedAt: before, content: "<p>igual</p>", tags: ["a"] });
    const items = [loadPublished(folder({ slug: post.slug, status: "published", tags: ["a", "b"] }, "<p>igual</p>"))];
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const summary = await processItems(items, { apply: true, advanceContentDate: true, now });
    expect(summary.updated).toBe(1);
    const saved = await models.BlogPost.findById(post._id).lean();
    expect(saved.tags).toEqual(["a", "b"]);
    expect(saved.contentUpdatedAt).toEqual(before);
    expect(log.mock.calls.flat().join(" ")).toContain("só metadados: data mantida");
  });

  it("com a opção, só link novo no texto (mesmo texto lido) não avança a data", async () => {
    const post = await createPost({ title: "Post D", status: "published", publishedAt: before, contentUpdatedAt: before, content: "<p>veja a página</p>" });
    const items = [loadPublished(folder({ slug: post.slug, status: "published" }, '<p>veja <a href="/blog/x">a página</a></p>'))];
    await processItems(items, { apply: true, advanceContentDate: true, now });
    const saved = await models.BlogPost.findById(post._id).lean();
    expect(saved.content).toContain("<a ");
    expect(saved.contentUpdatedAt).toEqual(before);
  });

  it("post sem mudança não tem a data avançada, mesmo com a opção", async () => {
    const post = await createPost({ title: "Post B", status: "published", publishedAt: before, contentUpdatedAt: before, content: "<p>igual</p>" });
    const items = [loadPublished(folder({ slug: post.slug, status: "published" }, "<p>igual</p>"))];
    const summary = await processItems(items, { apply: true, advanceContentDate: true, now });
    expect(summary.unchanged).toBe(1);
    expect((await models.BlogPost.findById(post._id).lean()).contentUpdatedAt).toEqual(before);
  });

  it("--help mostra a opção e não conecta nem grava", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["--help"])).toBeNull();
    expect(log.mock.calls.flat().join(" ")).toContain("--avancar-data-conteudo");
    expect(HELP).toMatch(/NUNCA muda/);
  });
});
