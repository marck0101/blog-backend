import { describe, expect, it } from "vitest";
import { api, asAdmin, createPost, models } from "../helpers.mjs";

const SITE = "https://blog.marck0101.com.br";
const pub = (extra) => createPost({ status: "published", published: true, publishedAt: new Date("2026-03-10T12:00:00Z"), ...extra });
const xml = async (path) => (await api().get(path)).text;

// Trecho <url> (ou <sitemap>) de um endereço
const entry = (text, loc) => text.match(new RegExp(`<(?:url|sitemap)>\\s*<loc>${loc}</loc>[\\s\\S]*?</(?:url|sitemap)>`))?.[0] ?? "";
const lastmod = (text, loc) => entry(text, loc).match(/<lastmod>([^<]+)<\/lastmod>/)?.[1] ?? null;

// Mexe só no updatedAt, como uma gravação técnica em lote faz
const touchUpdatedAt = (post, date) => models.BlogPost.collection.updateOne({ _id: post._id }, { $set: { updatedAt: new Date(date) } });

describe("/sitemap.xml: índice por tipo", () => {
  it("é um sitemapindex com os 3 filhos, mesmo sem posts", async () => {
    const res = await api().get("/sitemap.xml");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/xml; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
    expect(res.text).toContain("<sitemapindex");
    expect(res.text).not.toContain("<urlset");
    const locs = [...res.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([`${SITE}/sitemap-posts.xml`, `${SITE}/sitemap-temas.xml`, `${SITE}/sitemap-paginas.xml`]);
  });

  it("os filhos respondem urlset com os mesmos cabeçalhos", async () => {
    await pub({ slug: "um", cluster: "dashboards-e-bi" });
    for (const file of ["sitemap-posts.xml", "sitemap-temas.xml", "sitemap-paginas.xml"]) {
      const res = await api().get(`/${file}`);
      expect(res.status, file).toBe(200);
      expect(res.headers["content-type"]).toBe("application/xml; charset=utf-8");
      expect(res.headers["cache-control"]).toBe("public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
      expect(res.text).toContain("<urlset");
    }
  });

  it("nenhum arquivo tem changefreq, priority, XSL ou KML", async () => {
    await pub({ slug: "um", cluster: "dashboards-e-bi" });
    for (const file of ["sitemap.xml", "sitemap-posts.xml", "sitemap-temas.xml", "sitemap-paginas.xml"]) {
      const text = await xml(`/${file}`);
      expect(text, file).not.toMatch(/changefreq|priority|xml-stylesheet|\.xsl|kml/i);
    }
  });

  it("o lastmod de cada filho no índice é o maior lastmod dentro dele", async () => {
    await pub({ slug: "antigo", cluster: "dashboards-e-bi", publishedAt: new Date("2026-01-05T12:00:00Z") });
    await pub({ slug: "novo", cluster: "seguranca-na-diretoria", contentUpdatedAt: new Date("2026-05-20T12:00:00Z") });
    const index = await xml("/sitemap.xml");
    expect(lastmod(index, `${SITE}/sitemap-posts.xml`)).toBe("2026-05-20");
    expect(lastmod(index, `${SITE}/sitemap-temas.xml`)).toBe("2026-05-20");
    // /blog entra em paginas com a data do post mais recente
    expect(lastmod(index, `${SITE}/sitemap-paginas.xml`)).toBe("2026-05-20");
  });

  it("sem nenhum post, nenhum filho leva lastmod", async () => {
    const index = await xml("/sitemap.xml");
    expect(index).not.toContain("<lastmod>");
  });
});

describe("lastmod só de mudança real", () => {
  it("post editado só no updatedAt mantém o lastmod antigo (publishedAt, ou contentUpdatedAt se houver)", async () => {
    const sem = await pub({ slug: "sem-data", publishedAt: new Date("2026-02-01T12:00:00Z") });
    const com = await pub({ slug: "com-data", publishedAt: new Date("2026-02-02T12:00:00Z"), contentUpdatedAt: new Date("2026-04-15T12:00:00Z") });
    await touchUpdatedAt(sem, "2026-11-26T12:00:00Z");
    await touchUpdatedAt(com, "2026-11-26T12:00:00Z");

    const posts = await xml("/sitemap-posts.xml");
    expect(lastmod(posts, `${SITE}/blog/sem-data`)).toBe("2026-02-01");
    expect(lastmod(posts, `${SITE}/blog/com-data`)).toBe("2026-04-15");
    expect(posts).not.toContain("2026-11-26");
  });

  it("edição de conteúdo pela API muda o lastmod; edição menor não muda", async () => {
    const admin = await asAdmin();
    const post = await pub({ slug: "editavel", title: "Título original", content: '<p>Texto original com <a href="https://x.dev/a">link</a>.</p>' });
    expect(lastmod(await xml("/sitemap-posts.xml"), `${SITE}/blog/editavel`)).toBe("2026-03-10");

    // Correção técnica (UTM no link) com edicaoMenor: contentUpdatedAt não mexe
    const minor = await admin.put(`/api/posts/${post._id}`).send({
      slug: "editavel",
      content: '<p>Texto original com <a href="https://x.dev/a?utm_source=blog">link</a>.</p>',
      edicaoMenor: true,
    });
    expect(minor.status).toBe(200);
    expect((await models.BlogPost.findById(post._id).lean()).contentUpdatedAt).toBeNull();
    expect(lastmod(await xml("/sitemap-posts.xml"), `${SITE}/blog/editavel`)).toBe("2026-03-10");

    // Texto reescrito, sem a flag: a data muda
    const real = await admin.put(`/api/posts/${post._id}`).send({ slug: "editavel", content: "<p>Texto reescrito para valer, com mais informação.</p>" });
    expect(real.status).toBe(200);
    const saved = await models.BlogPost.findById(post._id).lean();
    expect(saved.contentUpdatedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(lastmod(await xml("/sitemap-posts.xml"), `${SITE}/blog/editavel`)).toBe(saved.contentUpdatedAt.toISOString().slice(0, 10));
  });

  it("gravar o mesmo conteúdo não muda contentUpdatedAt; título, resumo, resposta direta e FAQ mudam", async () => {
    const admin = await asAdmin();
    const post = await pub({ slug: "campos", title: "Campos", excerpt: "Resumo", directAnswer: "Resposta", faq: [{ question: "P?", answer: "R." }] });
    const put = (body) => admin.put(`/api/posts/${post._id}`).send({ slug: "campos", ...body });
    const date = async () => (await models.BlogPost.findById(post._id).lean()).contentUpdatedAt;

    await put({ title: "Campos", excerpt: "Resumo", directAnswer: "Resposta", faq: [{ question: "P?", answer: "R." }], tags: ["a"] });
    expect(await date()).toBeNull();

    for (const change of [{ title: "Campos 2" }, { excerpt: "Resumo novo" }, { directAnswer: "Outra resposta" }, { faq: [{ question: "P?", answer: "R. mais completa" }] }]) {
      await models.BlogPost.collection.updateOne({ _id: post._id }, { $set: { contentUpdatedAt: null } });
      expect((await put(change)).status).toBe(200);
      expect(await date(), JSON.stringify(change)).toBeInstanceOf(Date);
    }
  });

  it("contentUpdatedAt: null pela API volta a data pública para a de publicação (P-20261205-01)", async () => {
    const admin = await asAdmin();
    const post = await pub({ slug: "sem-cpa", content: "<p>CPA de R$ 12 no cliente.</p>", contentUpdatedAt: new Date("2026-12-05T04:00:00Z") });
    expect(lastmod(await xml("/sitemap-posts.xml"), `${SITE}/blog/sem-cpa`)).toBe("2026-12-05");

    const res = await admin.put(`/api/posts/${post._id}`).send({ slug: "sem-cpa", contentUpdatedAt: null });
    expect(res.status).toBe(200);
    expect((await models.BlogPost.findById(post._id).lean()).contentUpdatedAt).toBeNull();
    expect(lastmod(await xml("/sitemap-posts.xml"), `${SITE}/blog/sem-cpa`)).toBe("2026-03-10");

    // Na mesma gravação da correção de texto: o null vence a data automática
    const both = await admin.put(`/api/posts/${post._id}`).send({ slug: "sem-cpa", content: "<p>Texto sem o CPA.</p>", contentUpdatedAt: null });
    expect(both.status).toBe(200);
    const saved = await models.BlogPost.findById(post._id).lean();
    expect(saved.content).toBe("<p>Texto sem o CPA.</p>");
    expect(saved.contentUpdatedAt).toBeNull();
  });

  it("contentUpdatedAt com data é ignorado, sem erro (só null muda)", async () => {
    const admin = await asAdmin();
    const post = await pub({ slug: "data-manual" });
    const res = await admin.put(`/api/posts/${post._id}`).send({ slug: "data-manual", contentUpdatedAt: "2020-01-01T00:00:00Z" });
    expect(res.status).toBe(200);
    expect((await models.BlogPost.findById(post._id).lean()).contentUpdatedAt).toBeNull();

    const com = await pub({ slug: "data-manual-2", contentUpdatedAt: new Date("2026-04-15T12:00:00Z") });
    for (const value of ["2020-01-01T00:00:00Z", 123, "lixo", {}]) {
      const r = await admin.put(`/api/posts/${com._id}`).send({ slug: "data-manual-2", contentUpdatedAt: value });
      expect(r.status, JSON.stringify(value)).toBe(200);
      expect((await models.BlogPost.findById(com._id).lean()).contentUpdatedAt).toEqual(new Date("2026-04-15T12:00:00Z"));
    }
  });

  it("PUT com o post inteiro vindo do GET continua 200 e não muda contentUpdatedAt (P-20261205-10)", async () => {
    const admin = await asAdmin();
    const post = await pub({ slug: "inteiro", content: "<p>Texto.</p>", contentUpdatedAt: new Date("2026-04-15T12:00:00Z") });

    const got = await admin.get(`/api/posts/${post._id}`);
    expect(got.status).toBe(200);
    expect(got.body.contentUpdatedAt).toBe("2026-04-15T12:00:00.000Z");

    // Como a skill post-blog e os scripts do Cowork fazem: GET, mexe num campo, PUT de tudo
    const res = await admin.put(`/api/posts/${post._id}`).send({ ...got.body, category: "marketing" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = await models.BlogPost.findById(post._id).lean();
    expect(saved.category).toBe("marketing");
    expect(saved.contentUpdatedAt).toEqual(new Date("2026-04-15T12:00:00Z"));
    expect(lastmod(await xml("/sitemap-posts.xml"), `${SITE}/blog/inteiro`)).toBe("2026-04-15");

    // Post inteiro com texto mudado: a data vem da regra (agora), não do corpo
    const again = await admin.put(`/api/posts/${post._id}`).send({ ...got.body, content: "<p>Texto novo.</p>" });
    expect(again.status).toBe(200);
    const after = (await models.BlogPost.findById(post._id).lean()).contentUpdatedAt;
    expect(after.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("primeira publicação grava contentUpdatedAt = publishedAt; rascunho não tem", async () => {
    const admin = await asAdmin();
    const draft = await admin.post("/api/posts").send({ title: "Rascunho", category: "tecnologia", content: "<p>Conteúdo com mais de dez caracteres.</p>" });
    expect(draft.status).toBe(201);
    expect((await models.BlogPost.findById(draft.body._id).lean()).contentUpdatedAt).toBeNull();

    const res = await admin.put(`/api/posts/${draft.body._id}`).send({ status: "published" });
    expect(res.status).toBe(200);
    const saved = await models.BlogPost.findById(draft.body._id).lean();
    expect(saved.contentUpdatedAt).toEqual(saved.publishedAt);
  });

  it("a API pública do post devolve contentUpdatedAt", async () => {
    await pub({ slug: "publico", contentUpdatedAt: new Date("2026-04-15T12:00:00Z") });
    const res = await api().get("/api/posts/slug/publico");
    expect(res.status).toBe(200);
    expect(res.body.contentUpdatedAt).toBe("2026-04-15T12:00:00.000Z");
  });
});

describe("páginas e temas", () => {
  it("/pre-diagnostico e /sobre não têm lastmod; /blog tem a data do post mais recente", async () => {
    const a = await pub({ slug: "a", publishedAt: new Date("2026-01-10T12:00:00Z") });
    await pub({ slug: "b", publishedAt: new Date("2026-02-10T12:00:00Z") });
    await touchUpdatedAt(a, "2026-11-26T12:00:00Z");

    const paginas = await xml("/sitemap-paginas.xml");
    expect(entry(paginas, `${SITE}/pre-diagnostico`)).not.toContain("lastmod");
    expect(entry(paginas, `${SITE}/sobre`)).not.toContain("lastmod");
    expect(lastmod(paginas, `${SITE}/blog`)).toBe("2026-02-10");
  });

  it("tema (e season) usa a maior data de conteúdo dos seus posts, não o updatedAt", async () => {
    await models.Season.create({ slug: "serie-a", title: "Série A" });
    await pub({ slug: "t1", cluster: "dashboards-e-bi", season: "serie-a", publishedAt: new Date("2026-01-10T12:00:00Z") });
    await pub({ slug: "t0", cluster: "dashboards-e-bi", season: "serie-a", publishedAt: new Date("2026-01-01T12:00:00Z") });
    const t2 = await pub({ slug: "t2", cluster: "dashboards-e-bi", season: "serie-a", publishedAt: new Date("2026-02-10T12:00:00Z"), contentUpdatedAt: new Date("2026-06-01T12:00:00Z") });
    const outro = await pub({ slug: "t3", cluster: "seguranca-na-diretoria", publishedAt: new Date("2026-03-01T12:00:00Z") });
    await touchUpdatedAt(t2, "2026-11-26T12:00:00Z");
    await touchUpdatedAt(outro, "2026-11-26T12:00:00Z");

    const temas = await xml("/sitemap-temas.xml");
    expect(lastmod(temas, `${SITE}/temas/dashboards-e-bi`)).toBe("2026-06-01");
    expect(lastmod(temas, `${SITE}/temas/seguranca-na-diretoria`)).toBe("2026-03-01");
    expect(lastmod(temas, `${SITE}/seasons/serie-a`)).toBe("2026-06-01");
    expect(lastmod(temas, `${SITE}/seasons`)).toBe("2026-06-01");
    expect(temas).not.toContain("/temas/trafego-pago-medido");
  });

  it("season com menos de 3 posts publicados fica fora; com 3 entra (rascunho não conta)", async () => {
    await models.Season.create({ slug: "rasa", title: "Rasa" });
    await models.Season.create({ slug: "cheia", title: "Cheia" });
    await pub({ slug: "r1", cluster: "dashboards-e-bi", season: "rasa" });
    await pub({ slug: "r2", cluster: "dashboards-e-bi", season: "rasa" });
    await createPost({ slug: "r3-rascunho", cluster: "dashboards-e-bi", season: "rasa" });
    for (const s of ["c1", "c2", "c3"]) await pub({ slug: s, cluster: "dashboards-e-bi", season: "cheia" });

    const temas = await xml("/sitemap-temas.xml");
    expect(temas).not.toContain(`${SITE}/seasons/rasa<`);
    expect(temas).toContain(`<loc>${SITE}/seasons/cheia</loc>`);
    expect(temas).toContain(`<loc>${SITE}/seasons</loc>`);
    // os posts da season rasa continuam no sitemap de posts
    const posts = await xml("/sitemap-posts.xml");
    expect(posts).toContain(`<loc>${SITE}/blog/r1</loc>`);
  });

  it("rascunho e lixeira ficam fora dos filhos", async () => {
    await createPost({ slug: "rascunho", cluster: "dashboards-e-bi" });
    await pub({ slug: "lixeira", cluster: "dashboards-e-bi", deletedAt: new Date() });
    expect(await xml("/sitemap-posts.xml")).not.toContain("<loc>");
    expect(await xml("/sitemap-temas.xml")).not.toContain("<loc>");
  });
});

describe("llms", () => {
  it("llms.txt continua respondendo e llms-full usa a data de conteúdo", async () => {
    await pub({ slug: "llm", publishedAt: new Date("2026-03-10T12:00:00Z"), contentUpdatedAt: new Date("2026-05-20T12:00:00Z") });
    const other = await pub({ slug: "llm2", publishedAt: new Date("2026-03-11T12:00:00Z") });
    await touchUpdatedAt(other, "2026-11-26T12:00:00Z");

    const full = (await api().get("/llms-full.txt")).text;
    expect(full).toContain("- Atualizado em: 20/05/2026");
    expect(full).not.toContain("26/11/2026");
    expect((await api().get("/llms.txt")).status).toBe(200);
  });

  it("llms.txt lista o blog satélite (Blogger) antes do Optional", async () => {
    const txt = (await api().get("/llms.txt")).text;
    const satelite = txt.indexOf("## Blog satélite (Blogger)");
    expect(satelite).toBeGreaterThan(-1);
    expect(satelite).toBeLessThan(txt.indexOf("## Optional"));
    expect(txt).toContain("(https://marck0101.blogspot.com/)");
    expect(txt).toContain("(https://marck0101.blogspot.com/p/sobre-o-autor.html)");
    expect(txt).toContain("(https://marck0101.blogspot.com/2026/12/skills-claude-code-como-criar.html)");
  });
});
