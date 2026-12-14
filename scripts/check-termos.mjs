/**
 * Checagem de termos proibidos no conteúdo público (P-20261214-31).
 * SÓ LÊ arquivos locais. Não grava nada, não acessa rede nem banco.
 *
 * Uso (na pasta do blog-backend):
 *   npm run check:termos                  # varredura; sai 1 se houver achado em post PUBLICADO
 *   npm run check:termos -- --estrito     # rascunho também falha
 *   npm run check:termos -- --json        # saída em JSON
 *   npm run check:termos -- --fonte <pasta>  # soma uma pasta de páginas públicas nesta execução
 *   npm run check:termos:gate             # versão de prebuild/CI: só roda se o gate estiver ligado
 *
 * A lista de termos e a allowlist ficam em config/termos-proibidos.json (único lugar).
 * Posts: status vem do post.json; sem status = não publicado (só avisa).
 * Demais fontes (páginas, templates) contam como publicadas.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ_PADRAO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_REL = "config/termos-proibidos.json";
const LETRA = "[\\p{L}\\p{N}]";

/** Minúsculas e sem acento, mantendo o MESMO tamanho (para mapear posições de volta ao texto original). */
export function normalizar(texto) {
  return texto
    .split("")
    .map((c) => (c.normalize("NFD")[0] || c).toLowerCase()[0] || c)
    .join("");
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function validarConfig(cfg) {
  const erros = [];
  for (const [i, e] of (cfg.allowlist || []).entries()) {
    if (!e.arquivo || !e.trecho) erros.push(`allowlist[${i}]: informe "arquivo" e "trecho".`);
    if (!e.motivo || !String(e.motivo).trim()) erros.push(`allowlist[${i}] (${e.arquivo || "?"}): "motivo" é obrigatório.`);
  }
  return erros;
}

/** Monta as regras: { termo, tipo, re } em ordem de prioridade (palavra, prefixo, frase). */
export function montarRegras(cfg) {
  const regras = [];
  const sep = (t) => normalizar(t).trim().split(/\s+/).map(escapar).join("\\s+");
  for (const t of cfg.palavras || []) regras.push({ termo: t, tipo: "palavra", re: new RegExp(`(?<!${LETRA})${sep(t)}(?!${LETRA})`, "gu") });
  for (const t of cfg.prefixos || []) regras.push({ termo: `${t}*`, tipo: "prefixo", re: new RegExp(`(?<!${LETRA})${sep(t)}${LETRA}*`, "gu") });
  for (const t of cfg.frases || []) regras.push({ termo: t, tipo: "frase", re: new RegExp(`(?<!${LETRA})${sep(t)}(?!${LETRA})`, "gu") });
  return regras;
}

function trecho(texto, ini, fim) {
  const a = Math.max(0, ini - 50);
  const b = Math.min(texto.length, fim + 50);
  return (a > 0 ? "…" : "") + texto.slice(a, b).replace(/\s+/g, " ").trim() + (b < texto.length ? "…" : "");
}

/** Procura os termos num texto. Devolve [{ linha, termo, achado, contexto }]. */
export function acharTermos(texto, regras) {
  const norm = normalizar(texto);
  const usados = [];
  const achados = [];
  for (const r of regras) {
    r.re.lastIndex = 0;
    for (const m of norm.matchAll(r.re)) {
      const ini = m.index;
      const fim = ini + m[0].length;
      if (usados.some(([a, b]) => ini < b && fim > a)) continue; // um achado por trecho
      usados.push([ini, fim]);
      achados.push({
        linha: norm.slice(0, ini).split("\n").length,
        termo: r.termo,
        achado: texto.slice(ini, fim).replace(/\s+/g, " "),
        contexto: trecho(texto, ini, fim),
        _pos: ini,
      });
    }
  }
  return achados.sort((x, y) => x._pos - y._pos).map(({ _pos, ...resto }) => resto);
}

function ignorado(rel, cfg) {
  const r = rel.split(path.sep).join("/");
  return (cfg.ignorar || []).some((i) => (i.includes("/") || i.startsWith(".") ? r.includes(i) : r.split("/").includes(i)));
}

function* arquivos(dir, base, cfg) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    const rel = path.relative(base, abs);
    if (ignorado(rel, cfg)) continue;
    if (e.isDirectory()) yield* arquivos(abs, base, cfg);
    else if ((cfg.extensoes || []).includes(path.extname(e.name).toLowerCase())) yield abs;
  }
}

function statusDoPost(dirPost) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dirPost, "post.json"), "utf8"));
    return j.status === "published" ? "published" : j.status || "sem-status";
  } catch {
    return "sem-status";
  }
}

const permitido = (a, allow) =>
  allow.some((e) => e.arquivo === a.arquivo && normalizar(a.contexto).includes(normalizar(e.trecho)));

/** Varre as fontes da config. Devolve { achados, erros, avisos, arquivosLidos }. */
export function verificar({ raiz = RAIZ_PADRAO, cfg } = {}) {
  cfg = cfg || JSON.parse(fs.readFileSync(path.join(raiz, CONFIG_REL), "utf8"));
  const erros = validarConfig(cfg);
  const regras = montarRegras(cfg);
  const allow = cfg.allowlist || [];
  const achados = [];
  const avisos = [];
  let lidos = 0;
  if (erros.length) return { achados, erros, avisos, arquivosLidos: lidos };

  for (const f of cfg.fontes || []) {
    const dir = path.resolve(raiz, f.caminho);
    if (!fs.existsSync(dir)) {
      if (!f.opcional) erros.push(`Fonte não encontrada: ${f.caminho}`);
      else avisos.push(`Fonte opcional ausente (ignorada): ${f.caminho}`);
      continue;
    }
    for (const abs of arquivos(dir, dir, cfg)) {
      const relRaiz = path.relative(raiz, abs).split(path.sep).join("/");
      const relFonte = path.relative(dir, abs);
      const tipoPost = f.tipo === "posts" && relFonte.includes(path.sep);
      if (f.tipo === "posts" && !tipoPost) continue; // arquivos soltos de content/ são documentos internos
      const status = tipoPost ? statusDoPost(path.dirname(abs)) : "published";
      const texto = fs.readFileSync(abs, "utf8");
      lidos++;
      for (const a of acharTermos(texto, regras)) {
        const item = { arquivo: relRaiz, ...a, status, publicado: status === "published" };
        if (!permitido(item, allow)) achados.push(item);
      }
    }
  }
  return { achados, erros, avisos, arquivosLidos: lidos };
}

function main(argv) {
  const estrito = argv.includes("--estrito");
  const json = argv.includes("--json");
  const gate = argv.includes("--gate");
  const iR = argv.indexOf("--raiz");
  const raiz = iR >= 0 ? path.resolve(argv[iR + 1]) : RAIZ_PADRAO;
  const cfg = JSON.parse(fs.readFileSync(path.join(raiz, CONFIG_REL), "utf8"));

  if (gate && process.env.CHECK_TERMOS_ATIVO !== "1" && cfg.gate?.ativo !== true) {
    console.log("check:termos desligado (gate.ativo=false em config/termos-proibidos.json e CHECK_TERMOS_ATIVO != 1). Nada checado.");
    return 0;
  }

  // --fonte <pasta> (repetível): soma uma pasta de páginas públicas só nesta execução (ex.: o blog-front ao rodar de um worktree).
  argv.forEach((a, i) => {
    if (a === "--fonte" && argv[i + 1]) cfg.fontes.push({ caminho: argv[i + 1], tipo: "publico", opcional: false });
  });

  const r = verificar({ raiz, cfg });
  if (json) console.log(JSON.stringify(r, null, 2));
  else {
    for (const e of r.erros) console.error(`ERRO: ${e}`);
    for (const a of r.avisos) console.log(`aviso: ${a}`);
    for (const a of r.achados) {
      const nivel = a.publicado ? "PUBLICADO" : `AVISO (${a.status})`;
      console.log(`${nivel} ${a.arquivo}:${a.linha} termo "${a.termo}" achou "${a.achado}"\n    ${a.contexto}`);
    }
    const pub = r.achados.filter((a) => a.publicado).length;
    console.log(`\n${r.arquivosLidos} arquivos lidos; ${pub} achado(s) em publicado, ${r.achados.length - pub} em rascunho/agendado.`);
    if (r.achados.length) console.log(`Como corrigir: reescreva o trecho (ver 10-padroes/Regras de conteúdo). Exceção legítima: adicione em "allowlist" de ${CONFIG_REL} com arquivo, trecho e motivo.`);
  }
  if (r.erros.length) return 1;
  return r.achados.some((a) => a.publicado || estrito) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
