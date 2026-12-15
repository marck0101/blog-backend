import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { acharTermos, montarRegras, verificar } from "../../scripts/check-termos.mjs";

// P-20261214-31: verificador de termos proibidos (scripts/check-termos.mjs). Só lê arquivos; fixtures em pasta temporária.
const SCRIPT = path.join(import.meta.dirname, "..", "..", "scripts", "check-termos.mjs");
const CFG_REAL = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "config", "termos-proibidos.json"), "utf8"));
const regras = montarRegras(CFG_REAL);
const termos = (t) => acharTermos(t, regras).map((a) => a.termo);

const tmps = [];
function projeto({ posts = {}, paginas = {}, allowlist = [], gate } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "termos-"));
  tmps.push(raiz);
  fs.mkdirSync(path.join(raiz, "config"));
  fs.mkdirSync(path.join(raiz, "content"));
  fs.mkdirSync(path.join(raiz, "paginas"));
  const cfg = { ...CFG_REAL, fontes: [{ caminho: "content", tipo: "posts" }, { caminho: "paginas", tipo: "publico" }], allowlist, gate: gate || CFG_REAL.gate };
  fs.writeFileSync(path.join(raiz, "config", "termos-proibidos.json"), JSON.stringify(cfg));
  for (const [slug, p] of Object.entries(posts)) {
    const dir = path.join(raiz, "content", slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "post.json"), JSON.stringify(p.json));
    if (p.html !== undefined) fs.writeFileSync(path.join(dir, "content.html"), p.html);
  }
  for (const [nome, txt] of Object.entries(paginas)) {
    fs.mkdirSync(path.join(raiz, "paginas"), { recursive: true });
    fs.writeFileSync(path.join(raiz, "paginas", nome), txt);
  }
  return raiz;
}
const rodar = (raiz, ...args) => spawnSync(process.execPath, [SCRIPT, "--raiz", raiz, ...args], { encoding: "utf8", env: { ...process.env, CHECK_TERMOS_ATIVO: "" } });

afterEach(() => {
  while (tmps.length) fs.rmSync(tmps.pop(), { recursive: true, force: true });
});

describe("detecção", () => {
  it("pega variações de maiúsculas e acento", () => {
    expect(termos("Sou FREELANCER")).toEqual(["freelanc*"]);
    expect(termos("trabalho Freelancer, freelance e freela")).toEqual(["freelanc*", "freelanc*", "freela*"]);
    expect(termos("DISPONÍVEL PARA PROJETOS")).toEqual(["disponível para projetos"]);
    expect(termos("disponivel para projetos")).toEqual(["disponível para projetos"]);
    expect(termos("Estou   buscando\numa vaga")).toEqual(["estou buscando"]);
    expect(termos("Pequena Empresa e pequena  empresa")).toEqual(["pequena empresa", "pequena empresa"]);
    expect(termos("aberto a oportunidades; estou em busca; buscando oportunidade")).toHaveLength(3);
  });

  it("PME e PMEs só como palavra inteira", () => {
    expect(termos("As PMEs e a PME.")).toEqual(["PMEs", "PME"]);
    expect(termos("pme")).toEqual(["PME"]);
  });

  it("não acusa falso positivo", () => {
    for (const t of ["pequenas empresas", "o pmex2 e a pme2", "ASPME", "empresas pequenas", "buscando clientes", "disponível para todos", "negócios locais", "a pequena e a empresa"]) {
      expect(termos(t), t).toEqual([]);
    }
    expect(termos("epmes campmeão")).toEqual([]);
  });

  it("informa linha e contexto", () => {
    const [a] = acharTermos("linha 1\nlinha 2 com freelancer aqui\nlinha 3", regras);
    expect(a.linha).toBe(2);
    expect(a.achado).toBe("freelancer");
    expect(a.contexto).toContain("com freelancer aqui");
  });
});

describe("varredura de arquivos", () => {
  it("acha em frontmatter (post.json), alt de imagem e HTML, com arquivo e linha", () => {
    const raiz = projeto({
      posts: {
        "post-a": {
          json: { status: "published", title: "Guia para PMEs", tags: ["freelancer"], faq: [{ question: "q", answer: "Sou disponível para projetos" }] },
          html: '<p>ok</p>\n<img src="a.webp" alt="Mesa de pequena empresa" />\n<p>Estou buscando clientes</p>',
        },
      },
    });
    const { achados } = verificar({ raiz });
    const por = Object.groupBy(achados, (a) => a.arquivo);
    expect(por["content/post-a/post.json"].map((a) => a.termo).sort()).toEqual(["PMEs", "disponível para projetos", "freelanc*"].sort());
    const html = por["content/post-a/content.html"];
    expect(html.map((a) => [a.linha, a.termo])).toEqual([[2, "pequena empresa"], [3, "estou buscando"]]);
    expect(achados.every((a) => a.publicado)).toBe(true);
  });

  it("páginas públicas contam como publicadas; arquivos soltos de content/ e pastas ignoradas não entram", () => {
    const raiz = projeto({ paginas: { "sobre.html": "<h1>PME</h1>" } });
    fs.writeFileSync(path.join(raiz, "content", "NOTA.md"), "freelancer");
    fs.mkdirSync(path.join(raiz, "paginas", "admin"), { recursive: true });
    fs.writeFileSync(path.join(raiz, "paginas", "admin", "x.html"), "freelancer");
    fs.writeFileSync(path.join(raiz, "paginas", "app.test.js"), "freelancer");
    const { achados } = verificar({ raiz });
    expect(achados.map((x) => [x.arquivo, x.publicado])).toEqual([["paginas/sobre.html", true]]);
  });
});

describe("status, allowlist e código de saída", () => {
  const post = (status, html) => ({ json: status ? { status } : {}, html });

  it("sem achado: código 0", () => {
    const raiz = projeto({ posts: { a: post("published", "<p>negócios locais</p>") } });
    expect(rodar(raiz).status).toBe(0);
  });

  it("achado em publicado: código 1, com arquivo:linha, termo e como corrigir", () => {
    const raiz = projeto({ posts: { a: post("published", "<p>x</p>\n<p>Sou freelancer</p>") } });
    const r = rodar(raiz);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("PUBLICADO content/a/content.html:2");
    expect(r.stdout).toContain('termo "freelanc*"');
    expect(r.stdout).toContain("Como corrigir");
  });

  it("rascunho e agendado só avisam (código 0); --estrito falha", () => {
    const raiz = projeto({ posts: { a: post("draft", "<p>freelancer</p>"), b: post("", "<p>PME</p>") } });
    const r = rodar(raiz);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("AVISO (draft)");
    expect(r.stdout).toContain("AVISO (sem-status)");
    expect(rodar(raiz, "--estrito").status).toBe(1);
  });

  it("allowlist com motivo deixa passar só aquele arquivo e trecho", () => {
    const html = "<p>Citação: 'pequena empresa' do Sebrae.</p>\n<p>Outra pequena empresa</p>";
    const base = { posts: { a: post("published", html), b: post("published", "<p>Citação: 'pequena empresa' do Sebrae.</p>") } };
    const allowlist = [{ arquivo: "content/a/content.html", trecho: "Citação: 'pequena empresa'", motivo: "Citação literal do Sebrae" }];
    const { achados } = verificar({ raiz: projeto({ ...base, allowlist }) });
    expect(achados.map((x) => [x.arquivo, x.linha])).toEqual([["content/a/content.html", 2], ["content/b/content.html", 1]]);
  });

  it("allowlist sem motivo falha (código 1, mensagem clara)", () => {
    const raiz = projeto({
      posts: { a: post("published", "<p>pequena empresa</p>") },
      allowlist: [{ arquivo: "content/a/content.html", trecho: "pequena empresa", motivo: "  " }],
    });
    const r = rodar(raiz);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"motivo" é obrigatório');
  });
});

describe("gate de prebuild/CI", () => {
  const raizComAchado = (gate) => projeto({ posts: { a: { json: { status: "published" }, html: "<p>freelancer</p>" } }, gate });

  it("desligado por padrão: não checa e sai 0", () => {
    const r = rodar(raizComAchado({ ativo: false }), "--gate");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("desligado");
  });

  it("liga por config ou por CHECK_TERMOS_ATIVO=1", () => {
    expect(rodar(raizComAchado({ ativo: true }), "--gate").status).toBe(1);
    const raiz = raizComAchado({ ativo: false });
    const r = spawnSync(process.execPath, [SCRIPT, "--raiz", raiz, "--gate"], { encoding: "utf8", env: { ...process.env, CHECK_TERMOS_ATIVO: "1" } });
    expect(r.status).toBe(1);
  });
});

describe("conteúdo real do repositório", () => {
  it("config real é válida e a varredura roda sem erro", () => {
    const { erros, arquivosLidos } = verificar({});
    expect(erros).toEqual([]);
    expect(arquivosLidos).toBeGreaterThan(0);
  });

  it("gate ligado na config real e o conteúdo publicado passa (CI verde)", () => {
    expect(CFG_REAL.gate?.ativo).toBe(true);
    const r = spawnSync(process.execPath, [SCRIPT, "--gate"], { encoding: "utf8", env: { ...process.env, CHECK_TERMOS_ATIVO: "" } });
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/desligado/);
  });
});
