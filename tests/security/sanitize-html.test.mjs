import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { asAdmin, createPost, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { sanitizeHtml, looksDangerous } = require("../../app/utils/sanitizeHtml");

// SEC-01: o HTML dos posts e envios é limpo ao salvar
describe("sanitizeHtml", () => {
  it.each([
    ["script", '<p>a</p><script>alert(1)</script>'],
    ["evento onerror", '<img src="https://x/a.webp" onerror="alert(1)">'],
    ["javascript: no link", '<a href="javascript:alert(1)">clique</a>'],
    ["iframe", '<iframe src="https://evil.example"></iframe>'],
    ["formulário", '<form action="https://evil.example"><input name="senha"></form>'],
    ["style com url()", '<p style="background:url(https://evil.example/x)">a</p>'],
    ["imagem data:", '<img src="data:text/html;base64,PHNjcmlwdD4=">'],
  ])("remove %s", (_, html) => {
    expect(looksDangerous(sanitizeHtml(html))).toBe(false);
    expect(sanitizeHtml(html)).not.toMatch(/alert|evil\.example|onerror|<input/);
  });

  it("mantém a formatação do editor", () => {
    const html =
      '<h2>Título</h2><p style="text-align: center"><strong>negrito</strong> <em>itálico</em> <u>sub</u> <s>riscado</s></p>' +
      '<ul><li><p>item</p></li></ul><ol start="3"><li>três</li></ol><blockquote><p>citação</p></blockquote><hr>' +
      '<pre><code class="language-js">const a = 1;</code></pre>' +
      '<p><a href="https://site.com" target="_blank" rel="noopener noreferrer nofollow">link</a></p>' +
      '<img src="https://storage.googleapis.com/b/covers/1.webp" alt="Capa" width="1200" height="630" style="width: 50%; height: auto; display: block;">';
    const clean = sanitizeHtml(html);
    for (const piece of [
      "<h2>Título</h2>", 'style="text-align:center"', "<strong>negrito</strong>", "<u>sub</u>", "<s>riscado</s>",
      '<ol start="3">', "<blockquote>", "<hr />", 'class="language-js"', 'href="https://site.com"', 'target="_blank"',
      'alt="Capa"', 'width="1200"', 'height="630"', "width:50%",
    ]) {
      expect(clean).toContain(piece);
    }
  });

  describe("leitura em caminhos (P-28)", () => {
    const html =
      '<div data-path-choice="p1" data-path-step="1"><p><strong>Hipótese?</strong></p><ul><li><a href="#caminho-a">A</a></li></ul></div>' +
      '<section id="caminho-a" data-path="p1" data-path-branch="a"><h2 id="titulo-a">A</h2><p><a href="#final">fim</a></p></section>' +
      '<section id="final" data-path="p1" data-path-end="final"><h3 id="x-1">Fim</h3></section>';

    it("mantém a marcação do bloco de escolha e dos caminhos", () => {
      const clean = sanitizeHtml(html);
      for (const piece of [
        '<div data-path-choice="p1" data-path-step="1">', '<section id="caminho-a" data-path="p1" data-path-branch="a">',
        '<section id="final" data-path="p1" data-path-end="final">', '<h2 id="titulo-a">', '<h3 id="x-1">', 'href="#caminho-a"',
      ]) {
        expect(clean).toContain(piece);
      }
      expect(sanitizeHtml(clean)).toBe(clean);
    });

    it("outros atributos continuam saindo", () => {
      const clean = sanitizeHtml('<section onclick="x()" data-foo="1" class="y" id="a"><div id="b" data-path="p1" onmouseover="x()">t</div><p id="c">p</p></section>');
      // div sem data-poll nem data-path-* válido perde a tag (R-POLL-04); o texto fica
      expect(clean).toBe("<section id=\"a\">t<p>p</p></section>");
    });

    it.each([
      ['id com aspas', '<section id="a&quot; onclick=&quot;alert(1)">x</section>'],
      ["id com javascript:", '<section id="javascript:alert(1)">x</section>'],
      ["id maiúsculo", '<h2 id="Abc">x</h2>'],
      ["id com espaço", '<section id="a b">x</section>'],
      ["id longo", `<section id="${"a".repeat(41)}">x</section>`],
      ["data-path inválido", '<section data-path="<img>">x</section>'],
      ["data-path-step inválido", '<div data-path-step="1;2">x</div>'],
    ])("rejeita %s", (_, bad) => {
      const clean = sanitizeHtml(bad);
      expect(clean).not.toMatch(/\sid=|data-path|alert|onclick/);
    });

    it("script dentro de section continua removido", () => {
      expect(sanitizeHtml('<section id="a"><script>alert(1)</script>ok</section>')).toBe('<section id="a">ok</section>');
    });
  });

  it("link que abre em outra aba ganha noopener", () => {
    expect(sanitizeHtml('<a href="https://x.com" target="_blank">x</a>')).toContain('rel="noopener noreferrer"');
  });

  it("é estável: limpar duas vezes dá o mesmo resultado", () => {
    const once = sanitizeHtml('<p style="text-align: right">a<br>b</p><img src="https://x/a.webp" alt="">');
    expect(sanitizeHtml(once)).toBe(once);
  });

  it("conteúdo dos imports (content/) não perde nada perigoso nem formatação", () => {
    const dir = new URL("../../content/", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
    const files = readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith(".html"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const html = readFileSync(join(dir, String(file)), "utf8");
      const tags = (s) => (s.match(/<[a-z][a-z0-9]*/gi) || []).length;
      expect(tags(sanitizeHtml(html)), String(file)).toBe(tags(html));
    }
  });

  it("não-texto vira vazio", () => {
    expect(sanitizeHtml({ $ne: null })).toBe("");
  });
});

describe("rotas limpam o HTML ao salvar", () => {
  const evil = '<p>ok</p><script>alert(1)</script><img src="https://x/a.webp" onerror="alert(1)">';

  it("criar e editar post", async () => {
    const admin = await asAdmin();
    const created = await admin.post("/api/posts").send({ title: "Post", category: "design", content: evil });
    expect(created.status).toBe(201);
    expect(looksDangerous(created.body.content)).toBe(false);

    const updated = await admin.put(`/api/posts/${created.body._id}`).send({ content: evil });
    expect(looksDangerous(updated.body.content)).toBe(false);
    expect(updated.body.content).toContain("<p>ok</p>");
  });

  it("restaurar versão antiga com conteúdo perigoso também limpa", async () => {
    const admin = await asAdmin();
    const post = await createPost();
    await models.PostRevision.create({
      post: post._id,
      version: 1,
      snapshot: { title: "Velho", slug: post.slug, content: evil, category: "tecnologia" },
      hash: "velho",
    });
    const res = await admin.post(`/api/posts/${post._id}/revisions/1/restore`);
    expect(res.status).toBe(200);
    expect(looksDangerous(res.body.content)).toBe(false);
  });

  it("criar e editar envio", async () => {
    const admin = await asAdmin();
    const created = await admin.post("/api/campaigns").send({ subject: "Oi", content: evil });
    expect(looksDangerous(created.body.content)).toBe(false);
    const updated = await admin.patch(`/api/campaigns/${created.body._id}`).send({ content: evil });
    expect(looksDangerous(updated.body.content)).toBe(false);
  });
});

// R-POLL-04: o único div permitido é o marcador da enquete
describe("sanitizeHtml: enquete", () => {
  it("mantém <div data-poll> com chave válida", () => {
    expect(sanitizeHtml('<p>a</p><div data-poll="uso-de-utm"></div>')).toBe('<p>a</p><div data-poll="uso-de-utm"></div>');
  });

  it.each([
    ['<div data-poll="A b">texto</div>', "texto"],
    ['<div data-poll="ab">texto</div>', "texto"],
    ['<div data-poll="x\" onclick=\"a">texto</div>', "texto"],
    ['<div data-x="1" data-path="b" id="z">texto</div>', "texto"],
    ['<p data-poll="uso-de-utm" data-path="a">texto</p>', "<p>texto</p>"],
  ])("remove o que não é marcador de enquete: %s", (html, expected) => {
    expect(sanitizeHtml(html)).toBe(expected);
  });

  it("não deixa outros atributos no div da enquete", () => {
    expect(sanitizeHtml('<div data-poll="uso-de-utm" id="x" onclick="a()" style="color:red" data-path="y"></div>')).toBe(
      '<div data-poll="uso-de-utm"></div>'
    );
  });
});
// OPS-03 (02/12/2026): sanitize-html 2.18.2 com htmlparser2 10 (override, CommonJS na Vercel).
// Payloads dos avisos GHSA-jxwj-j7wr-gfrw, GHSA-x3q4-9hxx-gx8m, GHSA-cv27-6wvh-8x7j e GHSA-2rjc-9xvg-45j7.
describe("sanitizeHtml: avisos do sanitize-html 2.17", () => {
  it.each([
    '<textarea></textarea/><img src=x onerror=alert(1)></textarea>',
    '<p><noscript></p><img src=x onerror=alert(1)></noscript></p>',
    '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
    '<![CDATA[<noscript>]]><img src=x onerror=alert(1)>',
    '<svg><a><animate attributeName="href" values="javascript:alert(1)"/><text>x</text></a></svg>',
  ])("não deixa evento nem javascript: %s", (html) => {
    const out = sanitizeHtml(html);
    expect(out).not.toMatch(/onerror|javascript:|<meta|<noscript|<svg|<textarea/i);
  });
});

// P-20261203-06 (Sprint 03): tabela do editor (TipTap Table) e dos imports
describe("sanitizeHtml: tabela", () => {
  // O que o TipTap grava: style de largura na tabela, colgroup/col e colspan/rowspan em toda célula
  const tiptap =
    '<table style="min-width: 75px"><colgroup><col style="min-width: 25px"><col style="min-width: 25px"></colgroup><tbody>' +
    '<tr><th colspan="1" rowspan="1"><p>Faixa</p></th><th colspan="2" rowspan="1"><p>Tokens por mês</p></th></tr>' +
    '<tr><td colspan="1" rowspan="1"><p>Pequena</p></td><td colspan="1" rowspan="1"><p>até 1 milhão</p></td><td colspan="1" rowspan="1"><p><strong>uso</strong></p></td></tr>' +
    "</tbody></table>";

  it("mantém linhas, colunas, cabeçalho e mesclagem; tira style e colgroup", () => {
    const clean = sanitizeHtml(tiptap);
    expect(clean).toBe(
      "<table><tbody>" +
        '<tr><th colspan="1" rowspan="1"><p>Faixa</p></th><th colspan="2" rowspan="1"><p>Tokens por mês</p></th></tr>' +
        '<tr><td colspan="1" rowspan="1"><p>Pequena</p></td><td colspan="1" rowspan="1"><p>até 1 milhão</p></td><td colspan="1" rowspan="1"><p><strong>uso</strong></p></td></tr>' +
        "</tbody></table>"
    );
    expect(sanitizeHtml(clean)).toBe(clean);
  });

  it("tabela escrita à mão (thead/tbody, th com scope) passa igual", () => {
    const html = '<table><thead><tr><th scope="col">A</th><th scope="row">B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>';
    expect(sanitizeHtml(html)).toBe(html);
  });

  it.each([
    ["style em qualquer tag da tabela", '<table style="background:url(https://evil.example)"><tbody style="color:red"><tr style="x"><td style="text-align:center">a</td></tr></tbody></table>'],
    ["evento", '<table onclick="alert(1)"><tr><td onmouseover="alert(1)">a</td></tr></table>'],
    ["colspan inválido", '<table><tr><td colspan="0">a</td><td colspan="100">b</td><td rowspan="1;x">c</td></tr></table>'],
    ["scope inválido ou em td", '<table><tr><th scope="x&quot;y">a</th><td scope="col">b</td></tr></table>'],
    ["atributos de layout antigos", '<table border="1" width="100%" class="x" id="t"><tr><td width="50" class="y" align="center">a</td></tr></table>'],
  ])("tira %s", (_, html) => {
    const clean = sanitizeHtml(html);
    expect(clean).not.toMatch(/style=|on\w+=|evil|alert|colspan="(0|100)"|rowspan="1;|scope="x|<td scope|border=|width=|class=|id=|align=/);
    expect(clean).toMatch(/<table>/);
  });

  it("a API guarda a tabela do editor sem style", async () => {
    const admin = await asAdmin();
    const created = await admin.post("/api/posts").send({ title: "Tabela", category: "design", content: tiptap });
    expect(created.status).toBe(201);
    const saved = await models.BlogPost.findById(created.body._id).lean();
    expect(saved.content).toBe(sanitizeHtml(tiptap));
    expect(saved.content).toContain('<th colspan="2" rowspan="1"><p>Tokens por mês</p></th>');
    expect(saved.content).not.toContain("style=");

    // Abrir e salvar de novo pelo painel não muda nada
    const again = await admin.put(`/api/posts/${created.body._id}`).send({ content: saved.content });
    expect(again.status).toBe(200);
    expect((await models.BlogPost.findById(created.body._id).lean()).content).toBe(saved.content);
  });
});
