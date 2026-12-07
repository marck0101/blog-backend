import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  buildReport,
  findMissingPillarLinks,
  findScheduledMentions,
  internalPath,
  linksTo,
} from "../../scripts/lib/linksPendentes.mjs";

const require = createRequire(import.meta.url);
const CLUSTERS = require("../../app/config/clusters");

// Só dados inventados: nenhum post real
const SITE = "https://blog.exemplo.test";
const post = (o) => ({ content: "", status: "published", deletedAt: null, cluster: null, isPillar: false, ...o });
const alvo = post({ title: "Como medir leads no funil", slug: "como-medir-leads" });
const agendado = (content) => post({ title: "Agendado", slug: "agendado", status: "planned", content });

describe("(a) agendados que citam um publicado", () => {
  const run = (content, extra = []) => findScheduledMentions([alvo, agendado(content), ...extra], SITE);

  it("detecta menção sem link", () => {
    const r = run("<p>Antes leia Como medir leads no funil com calma.</p>");
    expect(r).toHaveLength(1);
    expect(r[0].target.slug).toBe("como-medir-leads");
    expect(r[0].sources[0].slug).toBe("agendado");
  });

  it("ignora a menção que já tem link (URL completa)", () => {
    expect(run(`<p>Leia <a href="${SITE}/blog/como-medir-leads">Como medir leads no funil</a>.</p>`)).toEqual([]);
  });

  it("ignora a menção com link relativo", () => {
    expect(run('<p><a href="/blog/como-medir-leads/">Como medir leads no funil</a></p>')).toEqual([]);
  });

  it("link com outro texto de âncora também conta, e endereço antigo (previousSlugs) também", () => {
    const antigo = { ...alvo, previousSlugs: ["medir-leads"] };
    const r = findScheduledMentions([antigo, agendado('Como medir leads no funil: <a href="/blog/medir-leads">aqui</a>')], SITE);
    expect(r).toEqual([]);
  });

  it("link de outro site com o mesmo caminho não conta", () => {
    expect(run('Como medir leads no funil <a href="https://outro.test/blog/como-medir-leads">x</a>')).toHaveLength(1);
  });

  it("não vê menção no atributo, só no texto, e acha título sem acento/maiúscula", () => {
    expect(run('<img alt="Como medir leads no funil" src="a.png">')).toEqual([]);
    expect(run("COMO MEDIR LEADS NO FUNIL")).toHaveLength(1);
  });

  it("post não publicado (rascunho, agendado, lixeira) nunca é alvo", () => {
    const naoAlvos = [
      post({ title: "Título de rascunho longo", slug: "rascunho", status: "draft" }),
      post({ title: "Título de outro agendado", slug: "outro-agendado", status: "planned" }),
      post({ title: "Título na lixeira aqui", slug: "lixeira", deletedAt: new Date() }),
    ];
    const fonte = agendado("Título de rascunho longo, Título de outro agendado e Título na lixeira aqui.");
    expect(findScheduledMentions([...naoAlvos, fonte], SITE)).toEqual([]);
  });

  it("só agendados são fontes: publicado que cita sem linkar não entra", () => {
    const pub = post({ title: "Outro publicado", slug: "outro", content: "Como medir leads no funil" });
    expect(findScheduledMentions([alvo, pub], SITE)).toEqual([]);
  });
});

describe("linksTo / internalPath", () => {
  it("aceita URL completa, www, relativo, sem barra inicial, com query e âncora", () => {
    for (const h of [
      `${SITE}/blog/como-medir-leads`,
      "https://www.blog.exemplo.test/blog/como-medir-leads?utm_source=x#topo",
      "/blog/como-medir-leads",
      "blog/como-medir-leads",
    ]) {
      expect(linksTo(`<a href="${h}">x</a>`, alvo, SITE)).toBe(true);
    }
  });

  it("aceita link em Markdown e URL escrita por extenso", () => {
    expect(linksTo("[x](/blog/como-medir-leads)", alvo, SITE)).toBe(true);
    expect(linksTo(`veja ${SITE}/blog/como-medir-leads agora`, alvo, SITE)).toBe(true);
  });

  it("slug parecido não é o mesmo post; link externo é null", () => {
    expect(linksTo('<a href="/blog/como-medir-leads-2">x</a>', alvo, SITE)).toBe(false);
    expect(internalPath("https://outro.test/blog/a", SITE)).toBeNull();
    expect(internalPath("mailto:a@b.test", SITE)).toBeNull();
  });
});

describe("(b) pilar do tema", () => {
  const tema = CLUSTERS[0].slug;
  const pilar = post({ title: "Guia completo do tema", slug: "guia", cluster: tema, isPillar: true });
  const filho = (o) => post({ title: "Filho", slug: "filho", cluster: tema, ...o });

  it("aponta o post do tema sem link para o pilar", () => {
    const { missing } = findMissingPillarLinks([pilar, filho({ content: "<p>nada</p>" })], CLUSTERS, SITE);
    expect(missing).toHaveLength(1);
    expect(missing[0].pillar.slug).toBe("guia");
    expect(missing[0].posts.map((p) => p.slug)).toEqual(["filho"]);
  });

  it("não aponta quem linka o pilar (relativo ou completo)", () => {
    for (const href of ["/blog/guia", `${SITE}/blog/guia`]) {
      const r = findMissingPillarLinks([pilar, filho({ content: `<a href="${href}">guia</a>` })], CLUSTERS, SITE);
      expect(r.missing).toEqual([]);
    }
  });

  it("o próprio pilar não é apontado, mesmo sem link para si", () => {
    const r = findMissingPillarLinks([pilar], CLUSTERS, SITE);
    expect(r.missing).toEqual([]);
  });

  it("pilar não publicado não é alvo, e posts não publicados não são cobrados", () => {
    const rascunhoPilar = { ...pilar, status: "draft" };
    const r1 = findMissingPillarLinks([rascunhoPilar, filho({})], CLUSTERS, SITE);
    expect(r1.missing).toEqual([]);
    expect(r1.noPillar).toContain(tema);
    const r2 = findMissingPillarLinks([pilar, filho({ status: "planned" }), filho({ slug: "f2", status: "draft" })], CLUSTERS, SITE);
    expect(r2.missing).toEqual([]);
  });

  it("post de outro tema ou sem tema não é cobrado", () => {
    const r = findMissingPillarLinks([pilar, filho({ cluster: CLUSTERS[1].slug }), filho({ cluster: null })], CLUSTERS, SITE);
    expect(r.missing).toEqual([]);
  });
});

describe("buildReport", () => {
  it("monta o Markdown com as duas seções; modo API avisa que não vê agendados", () => {
    const tema = CLUSTERS[0].slug;
    const posts = [
      alvo,
      agendado("Como medir leads no funil"),
      post({ title: "Pilar do tema", slug: "pilar", cluster: tema, isPillar: true }),
      post({ title: "Filho do tema", slug: "filho", cluster: tema }),
    ];
    const md = buildReport({ posts, clusters: CLUSTERS, date: "2026-12-06", siteUrl: SITE, source: "banco" });
    expect(md).toContain("# Links internos pendentes (2026-12-06)");
    expect(md).toContain("agendado: Agendado (`agendado`)");
    expect(md).toContain("[Filho do tema](https://blog.exemplo.test/blog/filho)");
    const api = buildReport({ posts, clusters: CLUSTERS, date: "2026-12-06", siteUrl: SITE, source: "api" });
    expect(api).toContain("Modo API não enxerga agendados");
  });
});
