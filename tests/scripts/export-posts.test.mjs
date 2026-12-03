import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { createPost, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { toFiles, writeAll, assertOutDir, query } = require("../../scripts/export-posts");

// P-20261129-31: o Cowork não consegue copiar o HTML pelo painel; o Marcos exporta por script (só leitura)
describe("export-posts", () => {
  it("exporta post.json no formato do import-draft e o HTML, sem mudar o banco", async () => {
    const post = await createPost({
      title: "Como criar campanha",
      slug: "como-criar-campanha",
      excerpt: "Resumo",
      tags: ["em-revisao", "google ads"],
      content: '<p>Texto com <a href="/blog/x?utm_source=a">link</a></p>',
      status: "draft",
      published: false,
    });
    const before = await models.BlogPost.findById(post._id).lean();
    const found = await models.BlogPost.find(query(["--tag", "em-revisao"])).lean();
    expect(found.map((p) => p.slug)).toEqual(["como-criar-campanha"]);

    const out = fs.mkdtempSync(path.join(os.tmpdir(), "export-"));
    expect(writeAll(found, out)).toEqual(["como-criar-campanha: exportado (draft)"]);
    const meta = JSON.parse(fs.readFileSync(path.join(out, "como-criar-campanha", "post.json"), "utf8"));
    expect(meta).toMatchObject({ title: "Como criar campanha", slug: "como-criar-campanha", status: "draft", file: "content.html" });
    expect(meta).not.toHaveProperty("author");
    expect(fs.readFileSync(path.join(out, "como-criar-campanha", "content.html"), "utf8")).toContain("utm_source=a");

    // Segunda vez não sobrescreve sem --force
    expect(writeAll(found, out)[0]).toMatch(/pulado/);
    const after = await models.BlogPost.findById(post._id).lean();
    expect(after.updatedAt).toEqual(before.updatedAt);
  });

  it("recusa saída dentro do repositório fora de content/ e exige --tag ou slug", () => {
    expect(() => assertOutDir("scripts/saida")).toThrow(/content/);
    expect(() => assertOutDir(".")).toThrow(/content/);
    expect(assertOutDir("content/revisao")).toMatch(/content/);
    expect(() => assertOutDir()).toThrow(/--out/);
    expect(() => query(["--out", "x"])).toThrow(/--tag/);
    expect(query(["a", "b", "--out", "x"]).slug).toEqual({ $in: ["a", "b"] });
  });

  it("toFiles leva só campos editoriais", () => {
    const { meta } = toFiles({ title: "T", slug: "t", status: "draft", faq: [{ question: "q", answer: "a", _id: "1" }], authorEmail: "x@y" });
    expect(meta.faq).toEqual([{ question: "q", answer: "a" }]);
    expect(JSON.stringify(meta)).not.toContain("x@y");
  });
});
